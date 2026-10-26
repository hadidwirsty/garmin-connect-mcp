/**
 * Modul analitik performa lari berbasis endurance sports science.
 * Menyediakan kalkulasi Aerobic Decoupling (Cardiac Drift), Head-to-Head Comparison, dan Rekor Pribadi (PRs).
 */

import type {
  ActivityComparisonMetric,
  ActivityComparisonResult,
  AerobicDecouplingResult,
  PersonalRecordItem,
} from "../types/biometrics.js";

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
 * Menghitung Aerobic Decoupling (Cardiac Drift: Pw:HR / Speed:HR) dari daftar splits / laps.
 * Formula: Membandingkan rasio efisiensi paruh pertama (EF1) vs paruh kedua (EF2).
 * EF = Speed (m/s) / Heart Rate (bpm)
 * Decoupling % = ((EF1 - EF2) / EF1) * 100
 */
export function calculateAerobicDecoupling(splits: ActivitySplitInput[]): AerobicDecouplingResult {
  if (!splits || splits.length < 2) {
    return {};
  }

  const validSplits = splits.filter(
    (s) =>
      s.durationSeconds &&
      s.durationSeconds > 0 &&
      s.averageHeartRate &&
      s.averageHeartRate > 40 &&
      ((s.distanceMeters && s.distanceMeters > 0) || (s.averageSpeed && s.averageSpeed > 0)),
  );

  if (validSplits.length < 2) {
    return {};
  }

  const mid = Math.floor(validSplits.length / 2);
  const firstHalf = validSplits.slice(0, mid);
  const secondHalf = validSplits.slice(mid);

  const calcHalfEf = (half: ActivitySplitInput[]): number | undefined => {
    let totalDist = 0;
    let totalTime = 0;
    let totalHrTime = 0;

    for (const split of half) {
      const time = split.durationSeconds!;
      const dist = split.distanceMeters ?? (split.averageSpeed! * time);
      totalDist += dist;
      totalTime += time;
      totalHrTime += split.averageHeartRate! * time;
    }

    if (totalTime === 0 || totalHrTime === 0) return undefined;
    const avgSpeed = totalDist / totalTime; // m/s
    const avgHr = totalHrTime / totalTime; // bpm
    return avgSpeed / avgHr;
  };

  const ef1 = calcHalfEf(firstHalf);
  const ef2 = calcHalfEf(secondHalf);

  if (!ef1 || !ef2 || ef1 <= 0) {
    return {};
  }

  const decouplingPct = Math.round(((ef1 - ef2) / ef1) * 1000) / 10;

  let assessment = "";
  if (decouplingPct < 3.5) {
    assessment = "Aerobik Sangat Stabil (Decoupling Minimal - Aerobic Base Prima)";
  } else if (decouplingPct <= 5.0) {
    assessment = "Aerobik Stabil (Beban Sesuai Kapasitas Aerobik Zona 2)";
  } else if (decouplingPct <= 8.0) {
    assessment = "Cardiac Drift Moderat (Mulai Terjadi Kelelahan / Kebutuhan Hidrasi)";
  } else {
    assessment = "Cardiac Drift Tinggi (>8% - Intensitas Melebihi Aerobic Base / Kelelahan Signifikan)";
  }

  return {
    decouplingPct,
    assessment,
    firstHalfEf: Math.round(ef1 * 100000) / 100000,
    secondHalfEf: Math.round(ef2 * 100000) / 100000,
  };
}

/**
 * Membandingkan 2 aktivitas lari Garmin secara head-to-head.
 */
export function compareActivities(actA: any, actB: any): ActivityComparisonResult {
  const getVal = (act: any, keys: string[]): any => {
    for (const k of keys) {
      if (act[k] !== undefined && act[k] !== null) return act[k];
    }
    return undefined;
  };

  const idA = getVal(actA, ["activityId", "id"]) ?? 0;
  const nameA = getVal(actA, ["activityName", "name"]) ?? `Aktivitas #${idA}`;
  const dateA = getVal(actA, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const idB = getVal(actB, ["activityId", "id"]) ?? 0;
  const nameB = getVal(actB, ["activityName", "name"]) ?? `Aktivitas #${idB}`;
  const dateB = getVal(actB, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const comparisons: ActivityComparisonMetric[] = [];

  // 1. Distance
  const distA = getVal(actA, ["distance", "distanceMeters"]) ?? 0;
  const distB = getVal(actB, ["distance", "distanceMeters"]) ?? 0;
  const deltaDist = distB - distA;
  comparisons.push({
    metricName: "Jarak Tempuh (Distance)",
    valueA: `${(distA / 1000).toFixed(2)} km`,
    valueB: `${(distB / 1000).toFixed(2)} km`,
    delta: `${deltaDist >= 0 ? "+" : ""}${(deltaDist / 1000).toFixed(2)} km`,
    verdict: deltaDist > 50 ? "B Lebih Jauh" : deltaDist < -50 ? "A Lebih Jauh" : "Setara",
  });

  // 2. Duration
  const durA = getVal(actA, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const durB = getVal(actB, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const deltaDur = durB - durA;
  comparisons.push({
    metricName: "Durasi Total",
    valueA: formatDuration(durA),
    valueB: formatDuration(durB),
    delta: `${deltaDur >= 0 ? "+" : ""}${formatDuration(Math.abs(deltaDur))}`,
    verdict: deltaDur > 10 ? "B Lebih Lama" : deltaDur < -10 ? "A Lebih Lama" : "Setara",
  });

  // 3. Average Pace
  const speedA = getVal(actA, ["averageSpeed"]) ?? (durA > 0 ? distA / durA : 0);
  const speedB = getVal(actB, ["averageSpeed"]) ?? (durB > 0 ? distB / durB : 0);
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
  const hrA = getVal(actA, ["averageHR", "avgHeartRate", "averageHeartRate"]);
  const hrB = getVal(actB, ["averageHR", "avgHeartRate", "averageHeartRate"]);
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
  const cadA = getVal(actA, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
  const cadB = getVal(actB, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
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
  const elevA = getVal(actA, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
  const elevB = getVal(actB, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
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
 */
export function findPersonalRecords(activities: any[]): PersonalRecordItem[] {
  if (!activities || !Array.isArray(activities) || activities.length === 0) {
    return [];
  }

  interface PrCategoryDef {
    category: PersonalRecordItem["category"];
    minDist: number;
    maxDist: number;
  }

  const categories: PrCategoryDef[] = [
    { category: "1K", minDist: 900, maxDist: 1200 },
    { category: "5K", minDist: 4700, maxDist: 5400 },
    { category: "10K", minDist: 9500, maxDist: 10600 },
    { category: "Half Marathon (21.1K)", minDist: 20500, maxDist: 21800 },
    { category: "Marathon (42.2K)", minDist: 41500, maxDist: 43500 },
  ];

  const results: PersonalRecordItem[] = [];

  for (const cat of categories) {
    const candidates = activities.filter((a) => {
      const dist = a.distance ?? a.distanceMeters ?? 0;
      return dist >= cat.minDist && dist <= cat.maxDist;
    });

    if (candidates.length > 0) {
      // Cari durasi tercepat
      candidates.sort((a, b) => {
        const durA = a.duration ?? a.durationSeconds ?? Infinity;
        const durB = b.duration ?? b.durationSeconds ?? Infinity;
        return durA - durB;
      });

      const best = candidates[0];
      const dur = best.duration ?? best.durationSeconds ?? 0;
      const dist = best.distance ?? best.distanceMeters ?? 0;
      const speed = dur > 0 ? dist / dur : 0;

      results.push({
        category: cat.category,
        activityId: best.activityId ?? best.id,
        activityName: best.activityName ?? best.name ?? `Aktivitas #${best.activityId}`,
        date: best.startTimeLocal ?? best.startTimeGMT ?? "-",
        distanceMeters: Math.round(dist),
        durationSeconds: Math.round(dur),
        durationFormatted: formatDuration(dur),
        paceFormatted: formatPaceFromSpeed(speed),
        avgHeartRate: best.averageHR ?? best.averageHeartRate,
      });
    }
  }

  // Tambahkan Longest Run
  let longestAct: any = undefined;
  let maxDistance = 0;

  for (const a of activities) {
    const dist = a.distance ?? a.distanceMeters ?? 0;
    if (dist > maxDistance) {
      maxDistance = dist;
      longestAct = a;
    }
  }

  if (longestAct && maxDistance > 0) {
    const dur = longestAct.duration ?? longestAct.durationSeconds ?? 0;
    const speed = dur > 0 ? maxDistance / dur : 0;
    results.push({
      category: "Longest Run",
      activityId: longestAct.activityId ?? longestAct.id,
      activityName: longestAct.activityName ?? longestAct.name ?? `Aktivitas #${longestAct.activityId}`,
      date: longestAct.startTimeLocal ?? longestAct.startTimeGMT ?? "-",
      distanceMeters: Math.round(maxDistance),
      durationSeconds: Math.round(dur),
      durationFormatted: formatDuration(dur),
      paceFormatted: formatPaceFromSpeed(speed),
      avgHeartRate: longestAct.averageHR ?? longestAct.averageHeartRate,
    });
  }

  return results;
}
