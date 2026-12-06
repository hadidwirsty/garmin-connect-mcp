/**
 * Modul perbandingan dua sesi aktivitas lari secara head-to-head.
 */

import { formatDuration, formatPaceFromSpeed } from "./formatters.js";
import { getActivityValue } from "./shared.js";

import type { ActivityRawInput } from "./shared.js";
import type { ActivityComparisonMetric, ActivityComparisonResult } from "../types/biometrics.js";

/**
 * Membandingkan 2 aktivitas lari Garmin secara head-to-head tanpa tipe any.
 */
export function compareActivities(
  actA: ActivityRawInput,
  actB: ActivityRawInput,
): ActivityComparisonResult {
  const idA = getActivityValue<number>(actA, ["activityId", "id"]) ?? 0;
  const nameA = getActivityValue<string>(actA, ["activityName", "name"]) ?? `Aktivitas #${idA}`;
  const dateA = getActivityValue<string>(actA, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const idB = getActivityValue<number>(actB, ["activityId", "id"]) ?? 0;
  const nameB = getActivityValue<string>(actB, ["activityName", "name"]) ?? `Aktivitas #${idB}`;
  const dateB = getActivityValue<string>(actB, ["startTimeLocal", "startTimeGMT", "date"]) ?? "-";

  const comparisons: ActivityComparisonMetric[] = [];

  const distA = getActivityValue<number>(actA, ["distance", "distanceMeters"]) ?? 0;
  const distB = getActivityValue<number>(actB, ["distance", "distanceMeters"]) ?? 0;
  const deltaDist = distB - distA;
  comparisons.push({
    metricName: "Jarak Tempuh (Distance)",
    valueA: `${(distA / 1000).toFixed(2)} km`,
    valueB: `${(distB / 1000).toFixed(2)} km`,
    delta: `${deltaDist >= 0 ? "+" : ""}${(deltaDist / 1000).toFixed(2)} km`,
    verdict: deltaDist > 50 ? "B Lebih Jauh" : deltaDist < -50 ? "A Lebih Jauh" : "Setara",
  });

  const durA = getActivityValue<number>(actA, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const durB = getActivityValue<number>(actB, ["duration", "durationSeconds", "elapsedDuration"]) ?? 0;
  const deltaDur = durB - durA;
  comparisons.push({
    metricName: "Durasi Total",
    valueA: formatDuration(durA),
    valueB: formatDuration(durB),
    delta: `${deltaDur >= 0 ? "+" : ""}${formatDuration(Math.abs(deltaDur))}`,
    verdict: deltaDur > 10 ? "B Lebih Lama" : deltaDur < -10 ? "A Lebih Lama" : "Setara",
  });

  const speedA = getActivityValue<number>(actA, ["averageSpeed"]) ?? (durA > 0 ? distA / durA : 0);
  const speedB = getActivityValue<number>(actB, ["averageSpeed"]) ?? (durB > 0 ? distB / durB : 0);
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

  const hrA = getActivityValue<number>(actA, ["averageHR", "avgHeartRate", "averageHeartRate"]);
  const hrB = getActivityValue<number>(actB, ["averageHR", "avgHeartRate", "averageHeartRate"]);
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

  const cadA = getActivityValue<number>(actA, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
  const cadB = getActivityValue<number>(actB, ["averageRunningCadenceInStepsPerMinute", "averageCadence", "avgCadence"]);
  if (cadA && cadB) {
    const deltaCad = Math.round(cadB - cadA);
    comparisons.push({
      metricName: "Average Cadence",
      valueA: `${Math.round(cadA)} spm`,
      valueB: `${Math.round(cadB)} spm`,
      delta: `${deltaCad >= 0 ? "+" : ""}${deltaCad} spm`,
      verdict: deltaCad > 1 ? `B Lebih Tinggi (+${deltaCad} spm)` : deltaCad < -1 ? "A Lebih Tinggi" : "Setara",
    });
  }

  const elevA = getActivityValue<number>(actA, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
  const elevB = getActivityValue<number>(actB, ["elevationGain", "totalElevationGain", "elevationGainMeters"]);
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
