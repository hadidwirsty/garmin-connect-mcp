/**
 * Utilitas downsampling dan agregasi statistik telemetri aktivitas lari.
 * Mengurangi kepadatan sampel per-detik untuk menjaga batas context window LLM.
 */

import type {
  TelemetryPoint,
  TelemetryStreamSummary,
} from "../types/biometrics.js";

export interface DownsampleResult {
  summary: TelemetryStreamSummary;
  records: TelemetryPoint[];
}

export function formatPace(metersPerSecond?: number): string | undefined {
  if (!metersPerSecond || metersPerSecond <= 0) return undefined;
  const secondsPerKm = 1000 / metersPerSecond;
  const minutes = Math.floor(secondsPerKm / 60);
  const seconds = Math.round(secondsPerKm % 60);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")} /km`;
}

export function downsampleTelemetry(
  points: TelemetryPoint[],
  sampling: "1s" | "5s" | "10s" | "split" = "5s",
  extraSummary?: { vo2MaxExact?: number; vo2MaxDisplay?: number },
): DownsampleResult {
  if (!points || points.length === 0) {
    return {
      summary: {
        totalPoints: 0,
        samplingInterval: sampling,
        durationSeconds: 0,
      },
      records: [],
    };
  }

  // 1. Hitung agregasi statistik keseluruhan dari raw points
  let totalHr = 0;
  let countHr = 0;
  let maxHr = 0;

  let totalCadence = 0;
  let countCadence = 0;
  let maxCadence = 0;

  let totalPower = 0;
  let countPower = 0;
  let maxPower = 0;

  let totalSpeed = 0;
  let countSpeed = 0;

  let elevationGain = 0;
  let prevAltitude: number | undefined = undefined;

  for (const pt of points) {
    if (pt.heartRate !== undefined) {
      totalHr += pt.heartRate;
      countHr++;
      if (pt.heartRate > maxHr) maxHr = pt.heartRate;
    }
    if (pt.cadence !== undefined) {
      totalCadence += pt.cadence;
      countCadence++;
      if (pt.cadence > maxCadence) maxCadence = pt.cadence;
    }
    if (pt.power !== undefined) {
      totalPower += pt.power;
      countPower++;
      if (pt.power > maxPower) maxPower = pt.power;
    }
    if (pt.speed !== undefined && pt.speed > 0) {
      totalSpeed += pt.speed;
      countSpeed++;
    }
    if (pt.altitude !== undefined) {
      if (prevAltitude !== undefined && pt.altitude > prevAltitude) {
        elevationGain += pt.altitude - prevAltitude;
      }
      prevAltitude = pt.altitude;
    }
  }

  const firstPt = points[0];
  const lastPt = points[points.length - 1];
  const durationSeconds = Math.round((lastPt.timestamp - firstPt.timestamp) / 1000);
  const distanceMeters = lastPt.distanceMeters ?? (countSpeed > 0 ? (totalSpeed / countSpeed) * durationSeconds : undefined);

  const avgSpeed = countSpeed > 0 ? totalSpeed / countSpeed : undefined;

  // 2. Terapkan filtering / sampling
  let sampled: TelemetryPoint[] = [];

  if (sampling === "1s") {
    sampled = points;
  } else if (sampling === "split") {
    let lastKmMarker = -1;
    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      const dist = pt.distanceMeters ?? 0;
      const currentKm = Math.floor(dist / 1000);

      // Selalu sertakan titik awal, transisi km baru, dan titik akhir
      if (i === 0 || currentKm > lastKmMarker || i === points.length - 1) {
        sampled.push(pt);
        lastKmMarker = currentKm;
      }
    }
  } else {
    // interval berbasis waktu (5s atau 10s)
    const intervalSeconds = sampling === "10s" ? 10 : 5;
    let lastSampledTime = -Infinity;

    for (let i = 0; i < points.length; i++) {
      const pt = points[i];
      if (i === 0 || pt.timeOffsetSeconds - lastSampledTime >= intervalSeconds || i === points.length - 1) {
        sampled.push(pt);
        lastSampledTime = pt.timeOffsetSeconds;
      }
    }
  }

  return {
    summary: {
      totalPoints: sampled.length,
      samplingInterval: sampling,
      durationSeconds,
      distanceMeters: distanceMeters !== undefined ? Math.round(distanceMeters) : undefined,
      avgHeartRate: countHr > 0 ? Math.round(totalHr / countHr) : undefined,
      maxHeartRate: countHr > 0 ? maxHr : undefined,
      avgCadence: countCadence > 0 ? Math.round(totalCadence / countCadence) : undefined,
      maxCadence: countCadence > 0 ? maxCadence : undefined,
      avgPower: countPower > 0 ? Math.round(totalPower / countPower) : undefined,
      maxPower: countPower > 0 ? maxPower : undefined,
      avgPace: formatPace(avgSpeed),
      elevationGainMeters: Math.round(elevationGain * 10) / 10,
      vo2MaxExact: extraSummary?.vo2MaxExact,
      vo2MaxDisplay: extraSummary?.vo2MaxDisplay,
    },
    records: sampled,
  };
}
