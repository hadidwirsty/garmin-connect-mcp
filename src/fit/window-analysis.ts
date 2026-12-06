/**
 * Modul analisis jendela waktu spesifik dalam aktivitas lari (mis. Balke test 12/15 menit).
 */

import { formatPaceFromSpeed } from "./formatters.js";
import { normalizeHeartRateZones } from "./hr-zones.js";
import { CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS } from "./shared.js";

import type { NormalizedHrZone } from "./hr-zones.js";
import type {
  ActivityWindowResult,
  ActivityWindowSegment,
  HrZoneStat,
  TelemetryPoint,
} from "../types/biometrics.js";

export interface ActivityWindowOptions {
  activityId?: number;
  startOffsetSeconds: number;
  durationSeconds: number;
  segments?: number;
  heartRateZones?: unknown;
  preferredSport?: string;
}

function interpolateDistanceAt(
  sortedRecords: TelemetryPoint[],
  t: number,
  tMin: number,
  tMax: number,
): number {
  const n = sortedRecords.length;
  if (t <= tMin) return sortedRecords[0].distanceMeters ?? 0;
  if (t >= tMax) return sortedRecords[n - 1].distanceMeters ?? 0;

  let lo = 0;
  let hi = n - 2;
  let idx = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if ((sortedRecords[mid].timeOffsetSeconds ?? 0) <= t) {
      idx = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  const cur = sortedRecords[idx];
  const next = sortedRecords[idx + 1];
  const tCur = cur.timeOffsetSeconds ?? 0;
  const tNext = next.timeOffsetSeconds ?? 0;
  const dCur = cur.distanceMeters ?? 0;
  const dNext = next.distanceMeters ?? dCur;

  if (tNext <= tCur || tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS) {
    return dCur;
  }
  return dCur + ((t - tCur) / (tNext - tCur)) * (dNext - dCur);
}

function assignHeartRateZoneTime(
  hr: number,
  activeDt: number,
  positiveZones: NormalizedHrZone[],
  zoneTimes: Map<number, number>,
): void {
  const lowestZone = positiveZones[0];
  const highestZone = positiveZones[positiveZones.length - 1];

  if (lowestZone && hr < lowestZone.minHr) {
    zoneTimes.set(0, (zoneTimes.get(0) ?? 0) + activeDt);
    return;
  }
  if (highestZone && hr > highestZone.maxHr) {
    zoneTimes.set(
      highestZone.zoneNumber,
      (zoneTimes.get(highestZone.zoneNumber) ?? 0) + activeDt,
    );
    return;
  }

  for (const z of positiveZones) {
    if (hr >= z.minHr && hr <= z.maxHr) {
      zoneTimes.set(z.zoneNumber, (zoneTimes.get(z.zoneNumber) ?? 0) + activeDt);
      return;
    }
  }
  zoneTimes.set(0, (zoneTimes.get(0) ?? 0) + activeDt);
}

interface IntervalScanAccumulator {
  weightedHr: number;
  activeHrSeconds: number;
  maxHr: number;
  unrecordedSeconds: number;
  weightedCadence: number;
  activeCadenceSeconds: number;
  speedIntegratedDistance: number;
}

function scanIntervalSlice(
  sortedRecords: TelemetryPoint[],
  startPtr: number,
  intervalStart: number,
  intervalEnd: number,
  zoneConfig?: { positiveZones: NormalizedHrZone[]; zoneTimes: Map<number, number> },
): { nextPtr: number; acc: IntervalScanAccumulator } {
  const n = sortedRecords.length;
  let ptr = startPtr;

  while (ptr < n - 1) {
    const tCur = sortedRecords[ptr].timeOffsetSeconds ?? 0;
    const tNext = sortedRecords[ptr + 1].timeOffsetSeconds ?? tCur + 1;
    if (tNext <= intervalStart) {
      ptr++;
    } else {
      break;
    }
  }

  const acc: IntervalScanAccumulator = {
    weightedHr: 0,
    activeHrSeconds: 0,
    maxHr: 0,
    unrecordedSeconds: 0,
    weightedCadence: 0,
    activeCadenceSeconds: 0,
    speedIntegratedDistance: 0,
  };

  for (let i = ptr; i < n; i++) {
    const cur = sortedRecords[i];
    const tCur = cur.timeOffsetSeconds ?? 0;
    if (tCur >= intervalEnd) break;

    const tNext =
      i < n - 1
        ? (sortedRecords[i + 1].timeOffsetSeconds ?? tCur + 1)
        : Math.max(tCur + 1, intervalEnd);

    const overlapStart = Math.max(intervalStart, tCur);
    const overlapEnd = Math.min(intervalEnd, tNext);

    if (overlapEnd <= overlapStart) continue;

    const dt = overlapEnd - overlapStart;
    const isGap = tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS;

    let activeDt = dt;
    let gapDt = 0;

    if (isGap) {
      const activeEnd = tCur + 1;
      activeDt = Math.max(
        0,
        Math.min(overlapEnd, activeEnd) - Math.min(overlapStart, activeEnd),
      );
      gapDt = dt - activeDt;
    }

    if (gapDt > 0) {
      acc.unrecordedSeconds += gapDt;
    }

    if (activeDt > 0) {
      acc.speedIntegratedDistance += (cur.speed ?? 0) * activeDt;

      const hr = cur.heartRate;
      if (hr !== undefined && hr > 0) {
        acc.maxHr = Math.max(acc.maxHr, hr);
        acc.weightedHr += hr * activeDt;
        acc.activeHrSeconds += activeDt;

        if (zoneConfig) {
          assignHeartRateZoneTime(hr, activeDt, zoneConfig.positiveZones, zoneConfig.zoneTimes);
        }
      } else {
        acc.unrecordedSeconds += activeDt;
      }

      if (cur.cadence !== undefined && cur.cadence > 0) {
        acc.weightedCadence += cur.cadence * activeDt;
        acc.activeCadenceSeconds += activeDt;
      }
    }
  }

  return { nextPtr: ptr, acc };
}

/**
 * Menganalisis jendela waktu spesifik dalam aktivitas lari berbasis stream telemetri per-detik.
 */
export function analyzeActivityWindow(
  records: TelemetryPoint[],
  options: ActivityWindowOptions,
): ActivityWindowResult {
  const {
    activityId,
    startOffsetSeconds,
    durationSeconds,
    segments = 3,
    heartRateZones,
    preferredSport = "RUNNING",
  } = options;

  if (!records || records.length === 0) {
    throw new Error("Tidak ditemukan data telemetri stream dalam rekaman aktivitas.");
  }

  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new Error(
      `durationSeconds harus bernilai lebih besar dari 0 detik, diterima: ${durationSeconds}.`,
    );
  }

  const sortedRecords = [...records].sort(
    (a, b) => (a.timeOffsetSeconds ?? 0) - (b.timeOffsetSeconds ?? 0),
  );

  const tMin = sortedRecords[0].timeOffsetSeconds ?? 0;
  const tMax = sortedRecords[sortedRecords.length - 1].timeOffsetSeconds ?? 0;
  const endOffsetSeconds = startOffsetSeconds + durationSeconds;
  const numSegments = Math.max(1, segments);

  if (startOffsetSeconds < tMin) {
    throw new Error(
      `startOffsetSeconds (${startOffsetSeconds}) lebih kecil dari waktu awal rekaman aktivitas (${tMin} detik).`,
    );
  }

  if (startOffsetSeconds > tMax) {
    throw new Error(
      `startOffsetSeconds (${startOffsetSeconds}) melampaui durasi rekaman aktivitas (${tMax} detik).`,
    );
  }

  if (endOffsetSeconds > tMax) {
    throw new Error(
      `Jendela waktu melebihi akhir aktivitas: akhir jendela (detik ke-${endOffsetSeconds}) melampaui durasi rekaman aktivitas (detik ke-${tMax}). Harap sesuaikan startOffsetSeconds atau durationSeconds.`,
    );
  }

  const hasCumulativeDistance = sortedRecords.some(
    (p) => p.distanceMeters !== undefined && p.distanceMeters > 0,
  );

  const { profileName, zones } = normalizeHeartRateZones(heartRateZones, preferredSport);
  const zoneTimes = new Map<number, number>();
  for (const z of zones) {
    zoneTimes.set(z.zoneNumber, 0);
  }
  const positiveZones = zones
    .filter((z) => z.zoneNumber >= 1)
    .sort((a, b) => a.zoneNumber - b.zoneNumber);

  const overallScan = scanIntervalSlice(
    sortedRecords,
    0,
    startOffsetSeconds,
    endOffsetSeconds,
    { positiveZones, zoneTimes },
  );

  const overallDistanceMeters = hasCumulativeDistance
    ? Math.round(
        (interpolateDistanceAt(sortedRecords, endOffsetSeconds, tMin, tMax) -
          interpolateDistanceAt(sortedRecords, startOffsetSeconds, tMin, tMax)) *
          10,
      ) / 10
    : Math.round(overallScan.acc.speedIntegratedDistance * 10) / 10;
  const distanceCalculation = hasCumulativeDistance ? "kumulatif" : "pendekatan";

  const avgSpeed = overallDistanceMeters / durationSeconds;
  const avgHr =
    overallScan.acc.activeHrSeconds > 0
      ? Math.round((overallScan.acc.weightedHr / overallScan.acc.activeHrSeconds) * 10) / 10
      : 0;
  const avgCadence =
    overallScan.acc.activeCadenceSeconds > 0
      ? Math.round(
          (overallScan.acc.weightedCadence / overallScan.acc.activeCadenceSeconds) * 10,
        ) / 10
      : undefined;

  const timeInHrZones: HrZoneStat[] = zones.map((z) => {
    const sec = zoneTimes.get(z.zoneNumber) ?? 0;
    const pct = Math.round((sec / durationSeconds) * 1000) / 10;
    return {
      zoneNumber: z.zoneNumber,
      zoneName: z.zoneName,
      minHr: z.minHr,
      maxHr: z.maxHr,
      timeSeconds: sec,
      percentage: pct,
    };
  });

  const segmentDuration = durationSeconds / numSegments;
  const segmentsStats: ActivityWindowSegment[] = [];
  let recPtr = overallScan.nextPtr;

  for (let s = 0; s < numSegments; s++) {
    const segStart = startOffsetSeconds + s * segmentDuration;
    const segEnd = startOffsetSeconds + (s + 1) * segmentDuration;

    const segScan = scanIntervalSlice(sortedRecords, recPtr, segStart, segEnd);
    recPtr = segScan.nextPtr;

    const segDistMeters = hasCumulativeDistance
      ? Math.round(
          (interpolateDistanceAt(sortedRecords, segEnd, tMin, tMax) -
            interpolateDistanceAt(sortedRecords, segStart, tMin, tMax)) *
            10,
        ) / 10
      : Math.round(segScan.acc.speedIntegratedDistance * 10) / 10;

    const segAvgSpeed = segmentDuration > 0 ? segDistMeters / segmentDuration : 0;
    const segAvgHr =
      segScan.acc.activeHrSeconds > 0
        ? Math.round((segScan.acc.weightedHr / segScan.acc.activeHrSeconds) * 10) / 10
        : 0;
    const segAvgCad =
      segScan.acc.activeCadenceSeconds > 0
        ? Math.round(
            (segScan.acc.weightedCadence / segScan.acc.activeCadenceSeconds) * 10,
          ) / 10
        : undefined;

    segmentsStats.push({
      segmentIndex: s + 1,
      startOffsetSeconds: segStart,
      endOffsetSeconds: segEnd,
      durationSeconds: segmentDuration,
      unrecordedSeconds: segScan.acc.unrecordedSeconds,
      distanceMeters: segDistMeters,
      distanceCalculation,
      averageSpeedMps: Math.round(segAvgSpeed * 100) / 100,
      averagePace: formatPaceFromSpeed(segAvgSpeed),
      averageHeartRate: segAvgHr,
      maxHeartRate: segScan.acc.maxHr,
      averageCadence: segAvgCad,
    });
  }

  return {
    activityId,
    hrZoneProfileUsed: profileName,
    unrecordedSeconds: overallScan.acc.unrecordedSeconds,
    window: {
      startOffsetSeconds,
      endOffsetSeconds,
      durationSeconds,
    },
    metrics: {
      distanceMeters: overallDistanceMeters,
      distanceCalculation,
      averageSpeedMps: Math.round(avgSpeed * 100) / 100,
      averagePace: formatPaceFromSpeed(avgSpeed),
      averageHeartRate: avgHr,
      maxHeartRate: overallScan.acc.maxHr,
      averageCadence: avgCadence,
    },
    timeInHrZones,
    segments: segmentsStats,
  };
}
