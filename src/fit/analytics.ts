/**
 * Modul analitik performa lari berbasis endurance sports science.
 * Menyediakan kalkulasi Aerobic Decoupling (Cardiac Drift), Head-to-Head Comparison, dan Rekor Pribadi (PRs).
 */

import type {
  ActivityComparisonMetric,
  ActivityComparisonResult,
  ActivityWindowMetrics,
  ActivityWindowResult,
  ActivityWindowSegment,
  AerobicDecouplingResult,
  HrZoneStat,
  PersonalRecordItem,
  TelemetryPoint,
} from "../types/biometrics.js";

/**
 * Tipe representasi payload aktivitas Garmin Connect (mendukung fleksibilitas DTO / summaryDTO).
 */
export type ActivityRawInput = Record<string, unknown>;

/**
 * KONVENSI ambang batas untuk analisis Aerobic Decoupling (Cardiac Drift).
 * Ditulis sebagai konvensi metodologi endurance sports science (misal: Joe Friel / TrainingPeaks), bukan fakta mutlak.
 */
export const CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS = 0.5; // Kecepatan di bawah 0.5 m/s (~33 min/km) dikategorikan berhenti/jeda
export const CONVENTIONAL_MIN_MOVING_DURATION_SECONDS = 1200; // Minimal 20 menit (1200 detik) durasi bergerak untuk drift yang stabil
export const CONVENTIONAL_MAX_SPEED_CV = 0.15; // Maksimal 15% koefisien variasi kecepatan (CV = stdDev / mean) untuk steady-state run
export const CONVENTIONAL_MAX_MISSING_HR_RATIO = 0.15; // Maksimal 15% proporsi sampel bergerak tanpa data HR sebelum dianggap tidak andal
export const CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS = 15; // Ambang toleransi celah rekaman/jeda (auto-pause); selisih waktu di atas ini dibatasi ke 1 detik

function getDecouplingAssessment(decouplingPct: number): string {
  if (decouplingPct < 3.5) {
    return "Aerobik Sangat Stabil (Decoupling Minimal - Aerobic Base Prima)";
  } else if (decouplingPct <= 5.0) {
    return "Aerobik Stabil (Beban Sesuai Kapasitas Aerobik Zona 2)";
  } else if (decouplingPct <= 8.0) {
    return "Cardiac Drift Moderat (Mulai Terjadi Kelelahan / Kebutuhan Hidrasi)";
  } else {
    return "Cardiac Drift Tinggi (>8% - Intensitas Melebihi Aerobic Base / Kelelahan Signifikan)";
  }
}

/**
 * Format detik ke representasi MM:SS atau HH:MM:SS
 */
export function formatDuration(totalSeconds: number): string {
  if (!totalSeconds || isNaN(totalSeconds) || totalSeconds <= 0) return "00:00";
  const s = Math.round(totalSeconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;

  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Format kecepatan (m/s) ke pace lari (MM:SS /km)
 */
export function formatPaceFromSpeed(metersPerSecond?: number): string {
  if (!metersPerSecond || metersPerSecond <= 0) return "-";
  const secondsPerKm = 1000 / metersPerSecond;
  return `${formatDuration(secondsPerKm)} /km`;
}

/**
 * Interface data split / lap Garmin
 */
export interface ActivitySplitInput {
  distanceMeters?: number;
  durationSeconds?: number;
  averageHeartRate?: number;
  averageSpeed?: number;
}

/**
 * Helper untuk mengambil nilai numerik atau generik dari objek aktivitas dengan fallback array keys.
 */
function getValue<T = unknown>(record: ActivityRawInput, keys: string[]): T | undefined {
  for (const k of keys) {
    const val = record[k];
    if (val !== undefined && val !== null) {
      return val as T;
    }
  }
  return undefined;
}

/**
 * Mengekstrak dan menormalisasi array splits/laps dari objek aktivitas Garmin Connect secara type-safe.
 */
export function extractActivitySplits(activityData: unknown): ActivitySplitInput[] {
  if (!activityData || typeof activityData !== "object") return [];
  const record = activityData as ActivityRawInput;
  const rawSplits =
    (record["splitSummaries"] as unknown[]) ||
    (record["splits"] as unknown[]) ||
    (record["lapDTOs"] as unknown[]) ||
    [];

  if (!Array.isArray(rawSplits)) return [];

  return rawSplits.map((item) => {
    const s = (item && typeof item === "object" ? item : {}) as ActivityRawInput;
    const distanceMeters = getValue<number>(s, ["distance", "distanceMeters"]);
    const durationSeconds = getValue<number>(s, ["duration", "durationSeconds"]);
    const averageHeartRate = getValue<number>(s, ["averageHR", "averageHeartRate"]);
    const averageSpeed = getValue<number>(s, ["averageSpeed"]);

    return {
      distanceMeters,
      durationSeconds,
      averageHeartRate,
      averageSpeed,
    };
  });
}

/**
 * Opsi konfigurasi ambang batas untuk kalkulasi Aerobic Decoupling.
 */
export interface DecouplingStreamOptions {
  /**
   * Ambang batas durasi bergerak minimal dalam detik (default: CONVENTIONAL_MIN_MOVING_DURATION_SECONDS = 1200 / 20 menit).
   * Ditulis sebagai konvensi metodologi endurance sports science.
   */
  minMovingDurationSeconds?: number;
  /**
   * Maksimal koefisien variasi kecepatan (CV) untuk steady-state (default: CONVENTIONAL_MAX_SPEED_CV = 0.15).
   */
  maxSpeedCv?: number;
  /**
   * Maksimal rasio sampel HR hilang yang ditoleransi (default: CONVENTIONAL_MAX_MISSING_HR_RATIO = 0.15).
   */
  maxMissingHrRatio?: number;
  /**
   * Ambang kecepatan (m/s) di bawah mana pelari dianggap berhenti/jeda (default: CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS = 0.5).
   */
  stoppedSpeedThresholdMps?: number;
  /**
   * Ambang batas celah rekaman / jeda (auto-pause) maksimal dalam detik (default: CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS = 15).
   * Ditulis sebagai konvensi metodologi endurance sports science.
   * Jika selisih waktu antar-sampel melebihi konvensi ini, durasi jeda tidak dihitung sebagai waktu gerak (delta waktu dibatasi ke 1 detik).
   */
  maxSampleGapSeconds?: number;
}

/**
 * Menghitung Aerobic Decoupling (Cardiac Drift: Pw:HR / Speed:HR) berbasis STREAM telemetri per-detik.
 * Formula: Membandingkan rasio efisiensi paruh pertama (EF1) vs paruh kedua (EF2).
 * Pembagian paruh didasarkan pada WAKTU GERAK kumulatif (bukan jumlah titik sampel).
 * EF = Rata-rata Speed (m/s) / Rata-rata Heart Rate (bpm)
 * Decoupling % = ((EF1 - EF2) / EF1) * 100 (positif = cardiac drift)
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

  // 1. Buang sampel dengan kecepatan hampir nol (berhenti/jeda)
  const movingSamples = points.filter(
    (p) => p.speed !== undefined && p.speed >= stoppedSpeed,
  );

  // 2. Evaluasi proporsi kehilangan denyut jantung (HR) pada sampel bergerak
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

  // 3. Hitung interval durasi tiap sampel (dt) untuk pembagian waktu bergerak kumulatif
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
      rawDt = dtList[i - 1]; // titik terakhir memakai interval sebelumnya
    }

    // Tangani celah rekaman (mis. auto-pause atau jam tangan dijeda):
    // Jika selisih waktu antar-sampel melebihi konvensi (CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS = 15 detik),
    // waktu jeda tersebut tidak dihitung sebagai waktu gerak (dibatasi ke 1 detik sebagai unit waktu sampel titik berjalan).
    const dt = rawDt > maxSampleGap ? 1 : rawDt;
    dtList.push(dt);
  }

  const totalMovingSeconds = dtList.reduce((acc, dt) => acc + dt, 0);

  // Evaluasi durasi bergerak kumulatif terhadap konvensi batas minimum
  if (totalMovingSeconds < minDuration) {
    const minMins = Math.round(minDuration / 60);
    reasons.push(
      `Durasi bergerak (${Math.round(totalMovingSeconds)} detik) kurang dari konvensi minimum ${minMins} menit (${minDuration} detik) / Moving duration is under convention minimum`,
    );
  }

  // 4. Evaluasi variasi kecepatan (steady-state test melalui koefisien variasi CV)
  const speeds = movingWithHr.map((p) => p.speed!);
  const meanSpeed = speeds.reduce((a, b) => a + b, 0) / speeds.length;
  const variance =
    speeds.reduce((acc, v) => acc + Math.pow(v - meanSpeed, 2), 0) / speeds.length;
  const speedCv = meanSpeed > 0 ? Math.sqrt(variance) / meanSpeed : 0;
  if (speedCv > maxCv) {
    reasons.push(
      `Variasi kecepatan tinggi (CV = ${(speedCv * 100).toFixed(1)}% > ${Math.round(maxCv * 100)}%), terindikasi non-steady-state / High speed variation exceeds convention`,
    );
  }

  // 5. Bagi menjadi dua paruh berdasarkan WAKTU BERGERAK KUMULATIF (bukan jumlah sampel)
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

  const firstHalf = movingWithHr.slice(0, splitIdx);
  const firstHalfDt = dtList.slice(0, splitIdx);
  const secondHalf = movingWithHr.slice(splitIdx);
  const secondHalfDt = dtList.slice(splitIdx);

  const firstHalfTotalTime = firstHalfDt.reduce((acc, dt) => acc + dt, 0);
  const firstHalfAvgSpeed =
    firstHalfTotalTime > 0
      ? firstHalf.reduce((acc, p, idx) => acc + p.speed! * firstHalfDt[idx], 0) /
        firstHalfTotalTime
      : 0;
  const firstHalfAvgHr =
    firstHalfTotalTime > 0
      ? firstHalf.reduce((acc, p, idx) => acc + p.heartRate! * firstHalfDt[idx], 0) /
        firstHalfTotalTime
      : 0;
  const ef1 = firstHalfAvgHr > 0 ? firstHalfAvgSpeed / firstHalfAvgHr : 0;

  const secondHalfTotalTime = secondHalfDt.reduce((acc, dt) => acc + dt, 0);
  const secondHalfAvgSpeed =
    secondHalfTotalTime > 0
      ? secondHalf.reduce((acc, p, idx) => acc + p.speed! * secondHalfDt[idx], 0) /
        secondHalfTotalTime
      : 0;
  const secondHalfAvgHr =
    secondHalfTotalTime > 0
      ? secondHalf.reduce((acc, p, idx) => acc + p.heartRate! * secondHalfDt[idx], 0) /
        secondHalfTotalTime
      : 0;
  const ef2 = secondHalfAvgHr > 0 ? secondHalfAvgSpeed / secondHalfAvgHr : 0;

  if (ef1 <= 0 || ef2 <= 0) {
    return {
      method: "streams",
      reliability: {
        reliable: false,
        reasons: [...reasons, "Nilai Efficiency Factor tidak valid (<= 0)"],
      },
    };
  }

  const decouplingPct = Math.round(((ef1 - ef2) / ef1) * 1000) / 10;
  const assessment = getDecouplingAssessment(decouplingPct);
  const reliable = reasons.length === 0;

  return {
    method: "streams",
    decouplingPct,
    assessment,
    firstHalfEf: Math.round(ef1 * 100000) / 100000,
    secondHalfEf: Math.round(ef2 * 100000) / 100000,
    firstHalfAvgHr: Math.round(firstHalfAvgHr * 10) / 10,
    secondHalfAvgHr: Math.round(secondHalfAvgHr * 10) / 10,
    firstHalfAvgSpeed: Math.round(firstHalfAvgSpeed * 100) / 100,
    secondHalfAvgSpeed: Math.round(secondHalfAvgSpeed * 100) / 100,
    movingDurationSeconds: Math.round(totalMovingSeconds),
    reliability: {
      reliable,
      reasons,
    },
  };
}

/**
 * Menghitung Aerobic Decoupling (Cardiac Drift: Pw:HR / Speed:HR) berbasis SPLITS/LAPS (fallback).
 * Formula: Membandingkan rasio efisiensi paruh pertama (EF1) vs paruh kedua (EF2).
 * EF = Speed (m/s) / Heart Rate (bpm)
 * Decoupling % = ((EF1 - EF2) / EF1) * 100 (positif = cardiac drift)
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
    const meanSpeed = splitSpeeds.reduce((a, b) => a + b, 0) / splitSpeeds.length;
    const variance =
      splitSpeeds.reduce((acc, v) => acc + Math.pow(v - meanSpeed, 2), 0) / splitSpeeds.length;
    const speedCv = meanSpeed > 0 ? Math.sqrt(variance) / meanSpeed : 0;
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
  const firstHalf = validSplits.slice(0, mid);
  const secondHalf = validSplits.slice(mid);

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
    const avgSpeed = totalDist / totalTime; // m/s
    const avgHr = totalHrTime / totalTime; // bpm
    const ef = avgSpeed / avgHr;
    return { avgSpeed, avgHr, ef };
  };

  const m1 = calcHalfMetrics(firstHalf);
  const m2 = calcHalfMetrics(secondHalf);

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
  const assessment = getDecouplingAssessment(decouplingPct);
  const reliable = reasons.length === 0;

  return {
    method: "splits",
    decouplingPct,
    assessment,
    firstHalfEf: Math.round(m1.ef * 100000) / 100000,
    secondHalfEf: Math.round(m2.ef * 100000) / 100000,
    firstHalfAvgHr: Math.round(m1.avgHr * 10) / 10,
    secondHalfAvgHr: Math.round(m2.avgHr * 10) / 10,
    firstHalfAvgSpeed: Math.round(m1.avgSpeed * 100) / 100,
    secondHalfAvgSpeed: Math.round(m2.avgSpeed * 100) / 100,
    movingDurationSeconds: Math.round(totalDuration),
    reliability: {
      reliable,
      reasons,
    },
  };
}

/**
 * Menghitung Aerobic Decoupling (Cardiac Drift: Pw:HR / Speed:HR) dari input streams atau splits.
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

/**
 * Membandingkan 2 aktivitas lari Garmin secara head-to-head tanpa tipe any.
 */
export function compareActivities(
  actA: ActivityRawInput,
  actB: ActivityRawInput,
): ActivityComparisonResult {
  const idA = getValue<number>(actA, ["activityId", "id"]) ?? 0;
  const nameA = getValue<string>(actA, ["activityName", "name"]) ?? `Aktivitas #${idA}`;
  const dateA = getValue<string>(actA, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const idB = getValue<number>(actB, ["activityId", "id"]) ?? 0;
  const nameB = getValue<string>(actB, ["activityName", "name"]) ?? `Aktivitas #${idB}`;
  const dateB = getValue<string>(actB, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const comparisons: ActivityComparisonMetric[] = [];

  // 1. Distance
  const distA = getValue<number>(actA, ["distance", "distanceMeters"]) ?? 0;
  const distB = getValue<number>(actB, ["distance", "distanceMeters"]) ?? 0;
  const deltaDist = distB - distA;
  comparisons.push({
    metricName: "Jarak Tempuh (Distance)",
    valueA: `${(distA / 1000).toFixed(2)} km`,
    valueB: `${(distB / 1000).toFixed(2)} km`,
    delta: `${deltaDist >= 0 ? "+" : ""}${(deltaDist / 1000).toFixed(2)} km`,
    verdict: deltaDist > 50 ? "B Lebih Jauh" : deltaDist < -50 ? "A Lebih Jauh" : "Setara",
  });

  // 2. Duration
  const durA = getValue<number>(actA, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const durB = getValue<number>(actB, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const deltaDur = durB - durA;
  comparisons.push({
    metricName: "Durasi Total",
    valueA: formatDuration(durA),
    valueB: formatDuration(durB),
    delta: `${deltaDur >= 0 ? "+" : ""}${formatDuration(Math.abs(deltaDur))}`,
    verdict: deltaDur > 10 ? "B Lebih Lama" : deltaDur < -10 ? "A Lebih Lama" : "Setara",
  });

  // 3. Average Pace
  const speedA = getValue<number>(actA, ["averageSpeed"]) ?? (durA > 0 ? distA / durA : 0);
  const speedB = getValue<number>(actB, ["averageSpeed"]) ?? (durB > 0 ? distB / durB : 0);
  const paceSecA = speedA > 0 ? 1000 / speedA : 0;
  const paceSecB = speedB > 0 ? 1000 / speedB : 0;
  const deltaPaceSec = Math.round(paceSecB - paceSecA);

  comparisons.push({
    metricName: "Rata-rata Pace",
    valueA: formatPaceFromSpeed(speedA),
    valueB: formatPaceFromSpeed(speedB),
    delta: `${deltaPaceSec > 0 ? "+" : ""}${deltaPaceSec} s/km`,
    verdict:
      deltaPaceSec < -2
        ? `B Lebih Cepat (${Math.abs(deltaPaceSec)}s/km)`
        : deltaPaceSec > 2
          ? `A Lebih Cepat (${deltaPaceSec}s/km)`
          : "Pace Identik",
  });

  // 4. Heart Rate
  const hrA = getValue<number>(actA, ["averageHR", "avgHeartRate", "averageHeartRate"]);
  const hrB = getValue<number>(actB, ["averageHR", "avgHeartRate", "averageHeartRate"]);
  if (hrA && hrB) {
    const deltaHr = Math.round(hrB - hrA);
    comparisons.push({
      metricName: "Average Heart Rate",
      valueA: `${Math.round(hrA)} bpm`,
      valueB: `${Math.round(hrB)} bpm`,
      delta: `${deltaHr >= 0 ? "+" : ""}${deltaHr} bpm`,
      verdict:
        deltaHr < -2
          ? `B Lebih Rendah (-${Math.abs(deltaHr)} bpm)`
          : deltaHr > 2
            ? `B Lebih Tinggi (+${deltaHr} bpm)`
            : "Denyut Jantung Setara",
    });
  }

  // 5. Cadence
  const cadA = getValue<number>(actA, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
  const cadB = getValue<number>(actB, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
  if (cadA && cadB) {
    const deltaCad = Math.round(cadB - cadA);
    comparisons.push({
      metricName: "Average Cadence",
      valueA: `${Math.round(cadA)} spm`,
      valueB: `${Math.round(cadB)} spm`,
      delta: `${deltaCad >= 0 ? "+" : ""}${deltaCad} spm`,
      verdict: deltaCad > 1 ? `B Lebih Tinggi (+${deltaCad} spm)` : deltaCad < -1 ? `A Lebih Tinggi` : "Setara",
    });
  }

  // 6. Elevation Gain
  const elevA = getValue<number>(actA, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
  const elevB = getValue<number>(actB, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
  if (elevA !== undefined && elevB !== undefined) {
    const deltaElev = Math.round(elevB - elevA);
    comparisons.push({
      metricName: "Elevation Gain",
      valueA: `${Math.round(elevA)} m`,
      valueB: `${Math.round(elevB)} m`,
      delta: `${deltaElev >= 0 ? "+" : ""}${deltaElev} m`,
      verdict: Math.abs(deltaElev) <= 5 ? "Elevasi Setara" : deltaElev > 0 ? "B Rute Lebih Menanjak" : "A Rute Lebih Menanjak",
    });
  }

  // 7. Efficiency Factor (Speed (m/min) / HR)
  if (speedA > 0 && speedB > 0 && hrA && hrB) {
    const efA = (speedA * 60) / hrA;
    const efB = (speedB * 60) / hrB;
    const deltaEf = efB - efA;
    comparisons.push({
      metricName: "Efficiency Factor (EF)",
      valueA: efA.toFixed(2),
      valueB: efB.toFixed(2),
      delta: `${deltaEf >= 0 ? "+" : ""}${deltaEf.toFixed(2)}`,
      verdict:
        deltaEf > 0.03
          ? "Efisiensi Kardiovaskular B Meningkat (Lebih Efisien)"
          : deltaEf < -0.03
            ? "Efisiensi Kardiovaskular A Lebih Baik"
            : "Tingkat Efisiensi Kardio Setara",
    });
  }

  // Ringkasan Keseluruhan (Overall Verdict)
  let overallVerdict = "Performa kedua sesi lari berada pada tingkat yang berimbang.";
  if (speedB > speedA && hrB && hrA && hrB <= hrA) {
    overallVerdict = "Progres Positif Nyata: Aktivitas B menunjukkan peningkatan kecepatan (pace lebih kencang) dengan beban kardiovaskular (HR) yang sama atau lebih hemat!";
  } else if (speedB > speedA && hrB && hrA && hrB > hrA) {
    overallVerdict = "Aktivitas B diselesaikan dengan pace lebih kencang namun menuntut respons denyut jantung yang lebih tinggi.";
  } else if (speedB <= speedA && hrB && hrA && hrB < hrA) {
    overallVerdict = "Aktivitas B merupakan sesi lari aerobik dengan penghematan energi fisiologis yang baik (denyut jantung lebih rileks).";
  }

  return {
    activityA: { id: idA, name: nameA, date: dateA },
    activityB: { id: idB, name: nameB, date: dateB },
    comparisons,
    overallVerdict,
  };
}

/**
 * Mencari upaya terbaik / Personal Records (PR) dari daftar aktivitas.
 *
 * Catatan Algoritma & Batasan:
 * Algoritma ini mengekstrak rekor dari RINGKASAN KESELURUHAN AKTIVITAS (top-level summary),
 * BUKAN dari segmen, splits, atau rolling-window di dalam rekaman detik/stream aktivitas.
 * Kategori jarak (1K, 5K, 10K, Half Marathon, Marathon) dicocokkan dengan memfilter aktivitas
 * yang total jaraknya berada dalam rentang toleransi perlombaan (race day GPS tolerance),
 * lalu memilih aktivitas dengan durasi keseluruhan tercepat.
 * Batasan: Split 5K tercepat yang dilakukan di tengah-tengah sesi lari 15K tidak akan terdeteksi
 * sebagai rekor 5K. Rekor 5K hanya diambil dari aktivitas yang memang berjarak ~5 km secara utuh.
 * 'Longest Run' murni mencari aktivitas lari dengan total jarak tempuh terjauh.
 */
export function findPersonalRecords(activities: ActivityRawInput[]): PersonalRecordItem[] {
  if (!activities || !Array.isArray(activities) || activities.length === 0) {
    return [];
  }

  interface PrCategoryDef {
    category: PersonalRecordItem["category"];
    minDist: number;
    maxDist: number;
  }

  // Rentang toleransi diperluas untuk mengakomodasi deviasi GPS perlombaan resmi (race day)
  const categories: PrCategoryDef[] = [
    { category: "1K", minDist: 900, maxDist: 1300 },
    { category: "5K", minDist: 4600, maxDist: 5500 },
    { category: "10K", minDist: 9400, maxDist: 10800 },
    { category: "Half Marathon (21.1K)", minDist: 20300, maxDist: 22500 },
    { category: "Marathon (42.2K)", minDist: 41000, maxDist: 44000 },
  ];

  const results: PersonalRecordItem[] = [];

  for (const cat of categories) {
    const candidates = activities.filter((a) => {
      const dist = getValue<number>(a, ["distance", "distanceMeters"]) ?? 0;
      return dist >= cat.minDist && dist <= cat.maxDist;
    });

    if (candidates.length > 0) {
      // Cari durasi tercepat
      candidates.sort((a, b) => {
        const durA = getValue<number>(a, ["duration", "durationSeconds"]) ?? Infinity;
        const durB = getValue<number>(b, ["duration", "durationSeconds"]) ?? Infinity;
        return durA - durB;
      });

      const best = candidates[0];
      const dur = getValue<number>(best, ["duration", "durationSeconds"]) ?? 0;
      const dist = getValue<number>(best, ["distance", "distanceMeters"]) ?? 0;
      const speed = dur > 0 ? dist / dur : 0;
      const actId = getValue<number>(best, ["activityId", "id"]) ?? 0;

      results.push({
        category: cat.category,
        activityId: actId,
        activityName: getValue<string>(best, ["activityName", "name"]) ?? `Aktivitas #${actId}`,
        date: getValue<string>(best, ["startTimeLocal", "startTimeGMT"]) ?? "-",
        distanceMeters: Math.round(dist),
        durationSeconds: Math.round(dur),
        durationFormatted: formatDuration(dur),
        paceFormatted: formatPaceFromSpeed(speed),
        avgHeartRate: getValue<number>(best, ["averageHR", "averageHeartRate"]),
      });
    }
  }

  // Tambahkan Longest Run
  let longestAct: ActivityRawInput | undefined = undefined;
  let maxDistance = 0;

  for (const a of activities) {
    const dist = getValue<number>(a, ["distance", "distanceMeters"]) ?? 0;
    if (dist > maxDistance) {
      maxDistance = dist;
      longestAct = a;
    }
  }

  if (longestAct && maxDistance > 0) {
    const dur = getValue<number>(longestAct, ["duration", "durationSeconds"]) ?? 0;
    const speed = dur > 0 ? maxDistance / dur : 0;
    const actId = getValue<number>(longestAct, ["activityId", "id"]) ?? 0;
    results.push({
      category: "Longest Run",
      activityId: actId,
      activityName: getValue<string>(longestAct, ["activityName", "name"]) ?? `Aktivitas #${actId}`,
      date: getValue<string>(longestAct, ["startTimeLocal", "startTimeGMT"]) ?? "-",
      distanceMeters: Math.round(maxDistance),
      durationSeconds: Math.round(dur),
      durationFormatted: formatDuration(dur),
      paceFormatted: formatPaceFromSpeed(speed),
      avgHeartRate: getValue<number>(longestAct, ["averageHR", "averageHeartRate"]),
    });
  }

  return results;
}

export interface NormalizedHrZone {
  zoneNumber: number;
  minHr: number;
  maxHr: number;
  zoneName: string;
}

export interface NormalizedHrZonesResult {
  profileName: string;
  zones: NormalizedHrZone[];
}

/**
 * Menormalkan data zona detak jantung (Garmin v2 DTO atau array zona sederhana) menjadi NormalizedHrZonesResult.
 * Memprioritaskan sport aktivitas (misal RUNNING), dengan fallback ke DEFAULT, lalu profil pertama yang tersedia.
 * Menghasilkan 6 bucket: bucket 0 ("Di bawah Z1 / Rest") dan zona 1 s.d. 5.
 */
export function normalizeHeartRateZones(
  zonesData: unknown,
  preferredSport = "RUNNING",
): NormalizedHrZonesResult {
  const fallbackResult: NormalizedHrZonesResult = {
    profileName: "Standard Fallback Profile",
    zones: [
      { zoneNumber: 0, minHr: 0, maxHr: 109, zoneName: "Di bawah Z1 / Rest" },
      { zoneNumber: 1, minHr: 110, maxHr: 130, zoneName: "Warm Up / Easy (Z1)" },
      { zoneNumber: 2, minHr: 131, maxHr: 150, zoneName: "Aerobic / Base (Z2)" },
      { zoneNumber: 3, minHr: 151, maxHr: 165, zoneName: "Tempo (Z3)" },
      { zoneNumber: 4, minHr: 166, maxHr: 179, zoneName: "Threshold (Z4)" },
      { zoneNumber: 5, minHr: 180, maxHr: 220, zoneName: "Maximum / VO2 Max (Z5)" },
    ],
  };

  if (!zonesData) return fallbackResult;

  if (Array.isArray(zonesData) && zonesData.length > 0) {
    const first = zonesData[0];

    // Format A: Garmin v2 DTO ({ zone1Floor, zone2Floor, ..., sport: 'RUNNING' | 'DEFAULT' })
    if (first && typeof first === "object" && "zone1Floor" in first) {
      const typedList = zonesData as Array<Record<string, unknown>>;
      const runningItem = typedList.find((z) => z.sport === preferredSport);
      const defaultItem = typedList.find((z) => z.sport === "DEFAULT");
      const selectedItem = runningItem ?? defaultItem ?? first;

      const profileName = (selectedItem.sport as string) || "Garmin User Profile";

      const z1Floor = (selectedItem.zone1Floor as number) || 120;
      const z2Floor = (selectedItem.zone2Floor as number) || 140;
      const z3Floor = (selectedItem.zone3Floor as number) || 160;
      const z4Floor = (selectedItem.zone4Floor as number) || 175;
      const z5Floor = (selectedItem.zone5Floor as number) || 185;
      const maxHr = (selectedItem.maxHeartRateUsed as number) || 220;

      return {
        profileName,
        zones: [
          { zoneNumber: 0, minHr: 0, maxHr: Math.max(0, z1Floor - 1), zoneName: "Di bawah Z1 / Rest" },
          { zoneNumber: 1, minHr: z1Floor, maxHr: z2Floor - 1, zoneName: "Warm Up / Easy (Z1)" },
          { zoneNumber: 2, minHr: z2Floor, maxHr: z3Floor - 1, zoneName: "Aerobic / Base (Z2)" },
          { zoneNumber: 3, minHr: z3Floor, maxHr: z4Floor - 1, zoneName: "Tempo (Z3)" },
          { zoneNumber: 4, minHr: z4Floor, maxHr: z5Floor - 1, zoneName: "Threshold (Z4)" },
          { zoneNumber: 5, minHr: z5Floor, maxHr: maxHr, zoneName: "Maximum / VO2 Max (Z5)" },
        ],
      };
    }

    // Format B: Array of { zoneNumber, zoneLowBoundary, zoneName }
    if (first && typeof first === "object" && "zoneLowBoundary" in first) {
      const typedList = (zonesData as Array<Record<string, unknown>>).map((z) => ({
        zoneNumber: Number(z.zoneNumber ?? 0),
        zoneLowBoundary: Number(z.zoneLowBoundary ?? 0),
        zoneName: String(z.zoneName ?? `Zone ${z.zoneNumber}`),
      }));

      const sorted = [...typedList].sort((a, b) => a.zoneNumber - b.zoneNumber);
      const z1 = sorted[0];
      const z1Low = z1 ? z1.zoneLowBoundary : 110;

      const mappedZones: NormalizedHrZone[] = [
        { zoneNumber: 0, minHr: 0, maxHr: Math.max(0, z1Low - 1), zoneName: "Di bawah Z1 / Rest" },
      ];

      sorted.forEach((z, idx) => {
        const next = sorted[idx + 1];
        const maxHr = next ? next.zoneLowBoundary - 1 : 220;
        mappedZones.push({
          zoneNumber: z.zoneNumber,
          minHr: z.zoneLowBoundary,
          maxHr,
          zoneName: z.zoneName,
        });
      });

      return {
        profileName: "Custom Zones",
        zones: mappedZones,
      };
    }
  }

  return fallbackResult;
}

export interface ActivityWindowOptions {
  activityId?: number;
  startOffsetSeconds: number;
  durationSeconds: number;
  segments?: number;
  heartRateZones?: unknown;
  preferredSport?: string;
}

/**
 * Menganalisis jendela waktu spesifik dalam aktivitas lari (misal: Balke test 12 menit)
 * berbasis rekaman stream telemetri per-detik. Seluruh kalkulasi dieksekusi secara deterministik
 * di server tanpa delegasi ke LLM.
 *
 * Konvensi:
 * 1. startOffsetSeconds dihitung relatif terhadap elapsed time (timestamp awal aktivitas t=0).
 * 2. Jeda rekaman (gap > 15 detik) ditangani konsisten dengan konvensi decoupling:
 *    saat integrasi pendekatan jarak, dt dibatasi ke 1 detik; waktu jeda selebihnya
 *    dialokasikan ke bucket "Di bawah Z1 / Jeda Rekaman".
 * 3. Batas jendela antar dua sampel menggunakan interpolasi linear untuk jarak kumulatif
 *    sehingga jumlah jarak segmen tepat sama dengan jarak jendela total.
 * 4. Invarian waktu zona: total detik semua bucket (zona 0 s.d. 5) tepat sama dengan durasi jendela.
 * 5. Jika jendela waktu melampaui akhir durasi aktivitas, error eksplisit dilempar (bukan terpotong diam-diam).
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

  // 3e. Jendela melewati akhir aktivitas: error jelas, bukan data terpotong diam-diam
  if (endOffsetSeconds > tMax) {
    throw new Error(
      `Jendela waktu melebihi akhir aktivitas: akhir jendela (detik ke-${endOffsetSeconds}) melampaui durasi rekaman aktivitas (detik ke-${tMax}). Harap sesuaikan startOffsetSeconds atau durationSeconds.`,
    );
  }

  // Evaluasi apakah stream memiliki jarak kumulatif (distanceMeters) yang valid
  const hasCumulativeDistance = sortedRecords.some(
    (p) => p.distanceMeters !== undefined && p.distanceMeters > 0,
  );

  // 3d. Interpolasi Linear Jarak Kumulatif pada waktu t
  function getInterpolatedDistance(t: number): number {
    if (!hasCumulativeDistance) return 0;
    if (t <= tMin) return sortedRecords[0].distanceMeters ?? 0;
    if (t >= tMax) return sortedRecords[sortedRecords.length - 1].distanceMeters ?? 0;

    for (let i = 0; i < sortedRecords.length - 1; i++) {
      const cur = sortedRecords[i];
      const next = sortedRecords[i + 1];
      const tCur = cur.timeOffsetSeconds ?? 0;
      const tNext = next.timeOffsetSeconds ?? 0;

      if (t >= tCur && t <= tNext) {
        const dCur = cur.distanceMeters ?? 0;
        const dNext = next.distanceMeters ?? dCur;
        if (tNext === tCur) return dCur;
        // Jika celah rekaman > 15 detik, jarak tidak bertambah selama jeda
        if (tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS) {
          return dCur;
        }
        const ratio = (t - tCur) / (tNext - tCur);
        return dCur + ratio * (dNext - dCur);
      }
    }
    return sortedRecords[sortedRecords.length - 1].distanceMeters ?? 0;
  }

  // Integrasi Kecepatan (mode pendekatan bila distanceMeters tidak tersedia di stream)
  function getSpeedIntegratedDistance(tA: number, tB: number): number {
    let dist = 0;
    for (let i = 0; i < sortedRecords.length; i++) {
      const cur = sortedRecords[i];
      const tCur = cur.timeOffsetSeconds ?? 0;
      const tNext =
        i < sortedRecords.length - 1
          ? (sortedRecords[i + 1].timeOffsetSeconds ?? tCur + 1)
          : Math.max(tCur + 1, tMax);

      const overlapStart = Math.max(tA, tCur);
      const overlapEnd = Math.min(tB, tNext);

      if (overlapEnd > overlapStart) {
        let rawDt = overlapEnd - overlapStart;
        if (tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS) {
          const activeUntil = tCur + 1;
          const activeSec =
            Math.max(0, Math.min(overlapEnd, activeUntil) - Math.min(overlapStart, activeUntil));
          rawDt = activeSec;
        }
        dist += (cur.speed ?? 0) * rawDt;
      }
    }
    return dist;
  }

  function calcIntervalDistance(
    tA: number,
    tB: number,
  ): { distanceMeters: number; distanceCalculation: "kumulatif" | "pendekatan" } {
    if (hasCumulativeDistance) {
      const dist = getInterpolatedDistance(tB) - getInterpolatedDistance(tA);
      return {
        distanceMeters: Math.round(dist * 10) / 10,
        distanceCalculation: "kumulatif",
      };
    } else {
      const dist = getSpeedIntegratedDistance(tA, tB);
      return {
        distanceMeters: Math.round(dist * 10) / 10,
        distanceCalculation: "pendekatan",
      };
    }
  }

  const overallDist = calcIntervalDistance(startOffsetSeconds, endOffsetSeconds);
  const actualDuration = durationSeconds;
  const avgSpeed = actualDuration > 0 ? overallDist.distanceMeters / actualDuration : 0;
  const avgPace = formatPaceFromSpeed(avgSpeed);

  // 3a & 3b. Distribusi Zona Heart Rate & Profil HR
  const { profileName, zones } = normalizeHeartRateZones(heartRateZones, preferredSport);
  const zoneTimes = new Map<number, number>();
  for (let z = 0; z <= 5; z++) {
    zoneTimes.set(z, 0);
  }

  let totalUnrecordedSeconds = 0;
  let totalWeightedHr = 0;
  let totalActiveHrSeconds = 0;
  let maxHr = 0;

  let totalWeightedCadence = 0;
  let totalActiveCadenceSeconds = 0;

  for (let i = 0; i < sortedRecords.length; i++) {
    const cur = sortedRecords[i];
    const tCur = cur.timeOffsetSeconds ?? 0;
    const tNext =
      i < sortedRecords.length - 1
        ? (sortedRecords[i + 1].timeOffsetSeconds ?? tCur + 1)
        : Math.max(tCur + 1, endOffsetSeconds);

    const overlapStart = Math.max(startOffsetSeconds, tCur);
    const overlapEnd = Math.min(endOffsetSeconds, tNext);

    if (overlapEnd > overlapStart) {
      const dt = overlapEnd - overlapStart;
      const isGap = tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS;

      let activeDt = dt;
      let gapDt = 0;

      if (isGap) {
        const activeEnd = tCur + 1;
        const activeSec =
          Math.max(0, Math.min(overlapEnd, activeEnd) - Math.min(overlapStart, activeEnd));
        activeDt = activeSec;
        gapDt = dt - activeDt;
      }

      if (gapDt > 0) {
        // Celah rekaman (auto-pause) dicatat sebagai unrecordedSeconds, BUKAN di bawah Z1 (HR tidak diketahui saat jeda)
        totalUnrecordedSeconds += gapDt;
      }

      if (activeDt > 0) {
        const hr = cur.heartRate;
        if (hr !== undefined && hr > 0) {
          maxHr = Math.max(maxHr, hr);
          totalWeightedHr += hr * activeDt;
          totalActiveHrSeconds += activeDt;

          const z1 = zones.find((z) => z.zoneNumber === 1);
          const z5 = zones.find((z) => z.zoneNumber === 5);
          if (z1 && hr < z1.minHr) {
            zoneTimes.set(0, (zoneTimes.get(0) ?? 0) + activeDt);
          } else if (z5 && hr > z5.maxHr) {
            zoneTimes.set(5, (zoneTimes.get(5) ?? 0) + activeDt);
          } else {
            let matched = false;
            for (const z of zones) {
              if (z.zoneNumber >= 1 && z.zoneNumber <= 5 && hr >= z.minHr && hr <= z.maxHr) {
                zoneTimes.set(z.zoneNumber, (zoneTimes.get(z.zoneNumber) ?? 0) + activeDt);
                matched = true;
                break;
              }
            }
            if (!matched) {
              zoneTimes.set(0, (zoneTimes.get(0) ?? 0) + activeDt);
            }
          }
        } else {
          zoneTimes.set(0, (zoneTimes.get(0) ?? 0) + activeDt);
        }

        if (cur.cadence !== undefined && cur.cadence > 0) {
          totalWeightedCadence += cur.cadence * activeDt;
          totalActiveCadenceSeconds += activeDt;
        }
      }
    }
  }

  const avgHr =
    totalActiveHrSeconds > 0
      ? Math.round((totalWeightedHr / totalActiveHrSeconds) * 10) / 10
      : 0;

  const avgCadence =
    totalActiveCadenceSeconds > 0
      ? Math.round((totalWeightedCadence / totalActiveCadenceSeconds) * 10) / 10
      : undefined;

  const timeInHrZones: HrZoneStat[] = zones.map((z) => {
    const sec = zoneTimes.get(z.zoneNumber) ?? 0;
    const pct = actualDuration > 0 ? Math.round((sec / actualDuration) * 1000) / 10 : 0;
    return {
      zoneNumber: z.zoneNumber,
      zoneName: z.zoneName,
      minHr: z.minHr,
      maxHr: z.maxHr,
      timeSeconds: sec,
      percentage: pct,
    };
  });

  // Statistik Per Segmen (3d: pembagian waktu linier)
  const segmentDuration = durationSeconds / numSegments;
  const segmentsStats: ActivityWindowSegment[] = [];

  for (let s = 0; s < numSegments; s++) {
    const segStart = startOffsetSeconds + s * segmentDuration;
    const segEnd = startOffsetSeconds + (s + 1) * segmentDuration;
    const segDist = calcIntervalDistance(segStart, segEnd);
    const segAvgSpeed = segmentDuration > 0 ? segDist.distanceMeters / segmentDuration : 0;
    const segAvgPace = formatPaceFromSpeed(segAvgSpeed);

    let segWeightedHr = 0;
    let segActiveHrSec = 0;
    let segMaxHr = 0;
    let segUnrecordedSec = 0;

    let segWeightedCad = 0;
    let segActiveCadSec = 0;

    for (let i = 0; i < sortedRecords.length; i++) {
      const cur = sortedRecords[i];
      const tCur = cur.timeOffsetSeconds ?? 0;
      const tNext =
        i < sortedRecords.length - 1
          ? (sortedRecords[i + 1].timeOffsetSeconds ?? tCur + 1)
          : Math.max(tCur + 1, segEnd);

      const overlapStart = Math.max(segStart, tCur);
      const overlapEnd = Math.min(segEnd, tNext);

      if (overlapEnd > overlapStart) {
        let activeDt = overlapEnd - overlapStart;
        if (tNext - tCur > CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS) {
          const activeUntil = tCur + 1;
          const activeSec =
            Math.max(0, Math.min(overlapEnd, activeUntil) - Math.min(overlapStart, activeUntil));
          activeDt = activeSec;
          segUnrecordedSec += (overlapEnd - overlapStart) - activeDt;
        }

        if (activeDt > 0) {
          if (cur.heartRate !== undefined && cur.heartRate > 0) {
            segMaxHr = Math.max(segMaxHr, cur.heartRate);
            segWeightedHr += cur.heartRate * activeDt;
            segActiveHrSec += activeDt;
          }
          if (cur.cadence !== undefined && cur.cadence > 0) {
            segWeightedCad += cur.cadence * activeDt;
            segActiveCadSec += activeDt;
          }
        }
      }
    }

    const segAvgHr =
      segActiveHrSec > 0 ? Math.round((segWeightedHr / segActiveHrSec) * 10) / 10 : 0;
    const segAvgCad =
      segActiveCadSec > 0 ? Math.round((segWeightedCad / segActiveCadSec) * 10) / 10 : undefined;

    segmentsStats.push({
      segmentIndex: s + 1,
      startOffsetSeconds: segStart,
      endOffsetSeconds: segEnd,
      durationSeconds: segmentDuration,
      unrecordedSeconds: segUnrecordedSec,
      distanceMeters: segDist.distanceMeters,
      distanceCalculation: segDist.distanceCalculation,
      averageSpeedMps: Math.round(segAvgSpeed * 100) / 100,
      averagePace: segAvgPace,
      averageHeartRate: segAvgHr,
      maxHeartRate: segMaxHr,
      averageCadence: segAvgCad,
    });
  }

  return {
    activityId,
    hrZoneProfileUsed: profileName,
    unrecordedSeconds: totalUnrecordedSeconds,
    window: {
      startOffsetSeconds,
      endOffsetSeconds,
      durationSeconds,
    },
    metrics: {
      distanceMeters: overallDist.distanceMeters,
      distanceCalculation: overallDist.distanceCalculation,
      averageSpeedMps: Math.round(avgSpeed * 100) / 100,
      averagePace: avgPace,
      averageHeartRate: avgHr,
      maxHeartRate: maxHr,
      averageCadence: avgCadence,
    },
    timeInHrZones,
    segments: segmentsStats,
  };
}
