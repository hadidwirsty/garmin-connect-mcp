/**
 * Modul kalkulasi Aerobic Decoupling (Cardiac Drift: Speed:HR) berbasis stream maupun splits/laps.
 */

import {
  CONVENTIONAL_MAX_MISSING_HR_RATIO,
  CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS,
  CONVENTIONAL_MAX_SPEED_CV,
  CONVENTIONAL_MIN_MOVING_DURATION_SECONDS,
  CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS,
  getActivityValue,
} from "./shared.js";

import type { ActivityRawInput } from "./shared.js";
import type { AerobicDecouplingResult, TelemetryPoint } from "../types/biometrics.js";

export interface ActivitySplitInput {
  distanceMeters?: number;
  durationSeconds?: number;
  averageHeartRate?: number;
  averageSpeed?: number;
}

export interface DecouplingStreamOptions {
  minMovingDurationSeconds?: number;
  maxSpeedCv?: number;
  maxMissingHrRatio?: number;
  stoppedSpeedThresholdMps?: number;
  maxSampleGapSeconds?: number;
}

function getDecouplingAssessment(decouplingPct: number): string {
  if (decouplingPct < 3.5) {
    return "Aerobik Sangat Stabil (Decoupling Minimal - Aerobic Base Prima)";
  }
  if (decouplingPct <= 5.0) {
    return "Aerobik Stabil (Beban Sesuai Kapasitas Aerobik Zona 2)";
  }
  if (decouplingPct <= 8.0) {
    return "Cardiac Drift Moderat (Mulai Terjadi Kelelahan / Kebutuhan Hidrasi)";
  }
  return "Cardiac Drift Tinggi (>8% - Intensitas Melebihi Aerobic Base / Kelelahan Signifikan)";
}

/**
 * Mengekstrak dan menormalisasi array splits/laps dari objek aktivitas Garmin Connect secara type-safe.
 */
export function extractActivitySplits(activityData: unknown): ActivitySplitInput[] {
  if (!activityData || typeof activityData !== "object") return [];
  const record = activityData as ActivityRawInput;
  const rawSplits = getActivityValue<unknown[]>(record, ["splitSummaries", "splits", "lapDTOs"]) ?? [];

  if (!Array.isArray(rawSplits)) return [];

  return rawSplits.map((item) => {
    const s = (item && typeof item === "object" ? item : {}) as ActivityRawInput;
    return {
      distanceMeters: getActivityValue<number>(s, ["distance", "distanceMeters"]),
      durationSeconds: getActivityValue<number>(s, ["duration", "durationSeconds"]),
      averageHeartRate: getActivityValue<number>(s, ["averageHR", "averageHeartRate"]),
      averageSpeed: getActivityValue<number>(s, ["averageSpeed"]),
    };
  });
}

function computeSpeedCv(speeds: number[]): number {
  if (speeds.length === 0) return 0;
  const meanSpeed = speeds.reduce((a, b) => a + b, 0) / speeds.length;
  if (meanSpeed <= 0) return 0;
  const variance =
    speeds.reduce((acc, v) => acc + Math.pow(v - meanSpeed, 2), 0) / speeds.length;
  return Math.sqrt(variance) / meanSpeed;
}

/**
 * Menghitung Aerobic Decoupling berbasis STREAM telemetri per-detik.
 */
export function calculateAerobicDecouplingFromStream(
  points: TelemetryPoint[],
  options: DecouplingStreamOptions = {},
): AerobicDecouplingResult {
  const minDuration =
    options.minMovingDurationSeconds ?? CONVENTIONAL_MIN_MOVING_DURATION_SECONDS;
  const maxCv = options.maxSpeedCv ?? CONVENTIONAL_MAX_SPEED_CV;
  const maxMissingHr = options.maxMissingHrRatio ?? CONVENTIONAL_MAX_MISSING_HR_RATIO;
  const stoppedSpeed =
    options.stoppedSpeedThresholdMps ?? CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS;

  if (!points || points.length === 0) {
    return {
      method: "streams",
      reliability: {
        reliable: false,
        reasons: ["Data stream kosong / Stream data is empty"],
      },
    };
  }

  const movingSamples = points.filter(
    (p) => p.speed !== undefined && p.speed >= stoppedSpeed,
  );
  const movingWithHr = movingSamples.filter(
    (p) => p.heartRate !== undefined && p.heartRate > 0,
  );
  const missingHrCount = movingSamples.length - movingWithHr.length;
  const missingHrRatio = movingSamples.length > 0 ? missingHrCount / movingSamples.length : 1;

  const reasons: string[] = [];

  if (missingHrRatio > maxMissingHr) {
    reasons.push(
      `Proporsi denyut jantung (HR) yang hilang (${Math.round(missingHrRatio * 100)}%) melebihi konvensi ${Math.round(maxMissingHr * 100)}% dari total sampel bergerak / Missing HR data exceeds convention`,
    );
  }

  if (movingWithHr.length < 2) {
    return {
      method: "streams",
      reliability: {
        reliable: false,
        reasons: [
          ...reasons,
          "Sampel bergerak valid tidak mencukupi (<2) untuk analisis / Insufficient valid moving samples (<2)",
        ],
      },
    };
  }

  const maxSampleGap =
    options.maxSampleGapSeconds ?? CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS;
  const dtList: number[] = [];
  for (let i = 0; i < movingWithHr.length; i++) {
    const cur = movingWithHr[i];
    let rawDt = 1;
    if (i < movingWithHr.length - 1) {
      const next = movingWithHr[i + 1];
      if (next.timeOffsetSeconds !== undefined && cur.timeOffsetSeconds !== undefined) {
        rawDt = Math.max(1, next.timeOffsetSeconds - cur.timeOffsetSeconds);
      } else if (next.timestamp && cur.timestamp) {
        rawDt = Math.max(1, Math.round((next.timestamp - cur.timestamp) / 1000));
      }
    } else if (i > 0) {
      rawDt = dtList[i - 1];
    }
    dtList.push(rawDt > maxSampleGap ? 1 : rawDt);
  }

  const totalMovingSeconds = dtList.reduce((acc, dt) => acc + dt, 0);

  if (totalMovingSeconds < minDuration) {
    const minMins = Math.round(minDuration / 60);
    reasons.push(
      `Durasi bergerak (${Math.round(totalMovingSeconds)} detik) kurang dari konvensi minimum ${minMins} menit (${minDuration} detik) / Moving duration is under convention minimum`,
    );
  }

  const speedCv = computeSpeedCv(movingWithHr.map((p) => p.speed!));
  if (speedCv > maxCv) {
    reasons.push(
      `Variasi kecepatan tinggi (CV = ${(speedCv * 100).toFixed(1)}% > ${Math.round(maxCv * 100)}%), terindikasi non-steady-state / High speed variation exceeds convention`,
    );
  }

  const targetHalfSeconds = totalMovingSeconds / 2;
  let accumulatedTime = 0;
  let splitIdx = 1;
  for (let i = 0; i < movingWithHr.length - 1; i++) {
    accumulatedTime += dtList[i];
    if (accumulatedTime >= targetHalfSeconds) {
      splitIdx = i + 1;
      break;
    }
  }
  splitIdx = Math.max(1, Math.min(movingWithHr.length - 1, splitIdx));

  const calcWeightedHalf = (slice: TelemetryPoint[], dtSlice: number[]) => {
    const totalTime = dtSlice.reduce((acc, dt) => acc + dt, 0);
    if (totalTime <= 0) return { avgSpeed: 0, avgHr: 0, ef: 0 };
    const avgSpeed = slice.reduce((acc, p, idx) => acc + p.speed! * dtSlice[idx], 0) / totalTime;
    const avgHr = slice.reduce((acc, p, idx) => acc + p.heartRate! * dtSlice[idx], 0) / totalTime;
    return { avgSpeed, avgHr, ef: avgHr > 0 ? avgSpeed / avgHr : 0 };
  };

  const h1 = calcWeightedHalf(movingWithHr.slice(0, splitIdx), dtList.slice(0, splitIdx));
  const h2 = calcWeightedHalf(movingWithHr.slice(splitIdx), dtList.slice(splitIdx));

  if (h1.ef <= 0 || h2.ef <= 0) {
    return {
      method: "streams",
      reliability: {
        reliable: false,
        reasons: [...reasons, "Nilai Efficiency Factor tidak valid (<= 0)"],
      },
    };
  }

  const decouplingPct = Math.round(((h1.ef - h2.ef) / h1.ef) * 1000) / 10;

  return {
    method: "streams",
    decouplingPct,
    assessment: getDecouplingAssessment(decouplingPct),
    firstHalfEf: Math.round(h1.ef * 100000) / 100000,
    secondHalfEf: Math.round(h2.ef * 100000) / 100000,
    firstHalfAvgHr: Math.round(h1.avgHr * 10) / 10,
    secondHalfAvgHr: Math.round(h2.avgHr * 10) / 10,
    firstHalfAvgSpeed: Math.round(h1.avgSpeed * 100) / 100,
    secondHalfAvgSpeed: Math.round(h2.avgSpeed * 100) / 100,
    movingDurationSeconds: Math.round(totalMovingSeconds),
    reliability: {
      reliable: reasons.length === 0,
      reasons,
    },
  };
}

/**
 * Menghitung Aerobic Decoupling berbasis SPLITS/LAPS (fallback).
 */
export function calculateAerobicDecouplingFromSplits(
  splits: ActivitySplitInput[],
  options: DecouplingStreamOptions = {},
): AerobicDecouplingResult {
  const minDuration =
    options.minMovingDurationSeconds ?? CONVENTIONAL_MIN_MOVING_DURATION_SECONDS;
  const maxCv = options.maxSpeedCv ?? CONVENTIONAL_MAX_SPEED_CV;

  if (!splits || splits.length < 2) {
    return {
      method: "splits",
      reliability: {
        reliable: false,
        reasons: [
          "Jumlah split valid tidak mencukupi (<2) untuk analisis / Insufficient valid splits (<2)",
        ],
      },
    };
  }

  const validSplits = splits.filter(
    (s) =>
      s.durationSeconds &&
      s.durationSeconds > 0 &&
      s.averageHeartRate &&
      s.averageHeartRate > 40 &&
      ((s.distanceMeters && s.distanceMeters > 0) || (s.averageSpeed && s.averageSpeed > 0)),
  );

  const reasons: string[] = [];
  const totalDuration = validSplits.reduce((acc, s) => acc + s.durationSeconds!, 0);

  if (totalDuration < minDuration) {
    const minMins = Math.round(minDuration / 60);
    reasons.push(
      `Durasi bergerak (${Math.round(totalDuration)} detik) kurang dari konvensi minimum ${minMins} menit (${minDuration} detik) / Moving duration is under convention minimum`,
    );
  }

  if (validSplits.length >= 2) {
    const splitSpeeds = validSplits.map(
      (s) => s.averageSpeed ?? s.distanceMeters! / s.durationSeconds!,
    );
    const speedCv = computeSpeedCv(splitSpeeds);
    if (speedCv > maxCv) {
      reasons.push(
        `Variasi kecepatan antar-split tinggi (CV = ${(speedCv * 100).toFixed(1)}% > ${Math.round(maxCv * 100)}%), terindikasi non-steady-state / High split speed variation exceeds convention`,
      );
    }
  }

  if (validSplits.length < 2) {
    return {
      method: "splits",
      reliability: {
        reliable: false,
        reasons: [
          ...reasons,
          "Jumlah split valid tidak mencukupi (<2) untuk analisis / Insufficient valid splits (<2)",
        ],
      },
    };
  }

  const mid = Math.floor(validSplits.length / 2);

  const calcHalfMetrics = (half: ActivitySplitInput[]) => {
    let totalDist = 0;
    let totalTime = 0;
    let totalHrTime = 0;

    for (const split of half) {
      const time = split.durationSeconds!;
      const dist = split.distanceMeters ?? split.averageSpeed! * time;
      totalDist += dist;
      totalTime += time;
      totalHrTime += split.averageHeartRate! * time;
    }

    if (totalTime === 0 || totalHrTime === 0) return undefined;
    const avgSpeed = totalDist / totalTime;
    const avgHr = totalHrTime / totalTime;
    return { avgSpeed, avgHr, ef: avgSpeed / avgHr };
  };

  const m1 = calcHalfMetrics(validSplits.slice(0, mid));
  const m2 = calcHalfMetrics(validSplits.slice(mid));

  if (!m1 || !m2 || m1.ef <= 0 || m2.ef <= 0) {
    return {
      method: "splits",
      reliability: {
        reliable: false,
        reasons: [...reasons, "Nilai Efficiency Factor tidak valid (<= 0)"],
      },
    };
  }

  const decouplingPct = Math.round(((m1.ef - m2.ef) / m1.ef) * 1000) / 10;

  return {
    method: "splits",
    decouplingPct,
    assessment: getDecouplingAssessment(decouplingPct),
    firstHalfEf: Math.round(m1.ef * 100000) / 100000,
    secondHalfEf: Math.round(m2.ef * 100000) / 100000,
    firstHalfAvgHr: Math.round(m1.avgHr * 10) / 10,
    secondHalfAvgHr: Math.round(m2.avgHr * 10) / 10,
    firstHalfAvgSpeed: Math.round(m1.avgSpeed * 100) / 100,
    secondHalfAvgSpeed: Math.round(m2.avgSpeed * 100) / 100,
    movingDurationSeconds: Math.round(totalDuration),
    reliability: {
      reliable: reasons.length === 0,
      reasons,
    },
  };
}

/**
 * Menghitung Aerobic Decoupling dari input streams atau splits.
 */
export function calculateAerobicDecoupling(
  input: ActivitySplitInput[] | TelemetryPoint[],
  options?: DecouplingStreamOptions,
): AerobicDecouplingResult {
  if (!input || input.length === 0) {
    return {};
  }
  const first = input[0];
  if ("timeOffsetSeconds" in first || "timestamp" in first) {
    return calculateAerobicDecouplingFromStream(input as TelemetryPoint[], options);
  }
  return calculateAerobicDecouplingFromSplits(input as ActivitySplitInput[], options);
}
