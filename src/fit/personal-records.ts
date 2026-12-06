/**
 * Modul deteksi rekor pribadi (Personal Records) dari daftar ringkasan aktivitas lari.
 */

import { formatDuration, formatPaceFromSpeed } from "./formatters.js";
import { getActivityValue } from "./shared.js";

import type { ActivityRawInput } from "./shared.js";
import type { PersonalRecordItem } from "../types/biometrics.js";

interface PrCategoryDef {
  category: PersonalRecordItem["category"];
  minDist: number;
  maxDist: number;
}

const PR_CATEGORIES: PrCategoryDef[] = [
  { category: "1K", minDist: 900, maxDist: 1300 },
  { category: "5K", minDist: 4600, maxDist: 5500 },
  { category: "10K", minDist: 9400, maxDist: 10800 },
  { category: "Half Marathon (21.1K)", minDist: 20300, maxDist: 22500 },
  { category: "Marathon (42.2K)", minDist: 41000, maxDist: 44000 },
];

function buildPrItem(
  category: PersonalRecordItem["category"],
  activity: ActivityRawInput,
  dist: number,
  dur: number,
): PersonalRecordItem {
  const speed = dur > 0 ? dist / dur : 0;
  const actId = getActivityValue<number>(activity, ["activityId", "id"]) ?? 0;

  return {
    category,
    activityId: actId,
    activityName:
      getActivityValue<string>(activity, ["activityName", "name"]) ?? `Aktivitas #${actId}`,
    date: getActivityValue<string>(activity, ["startTimeLocal", "startTimeGMT"]) ?? "-",
    distanceMeters: Math.round(dist),
    durationSeconds: Math.round(dur),
    durationFormatted: formatDuration(dur),
    paceFormatted: formatPaceFromSpeed(speed),
    avgHeartRate: getActivityValue<number>(activity, ["averageHR", "averageHeartRate"]),
  };
}

/**
 * Mencari upaya terbaik / Personal Records (PR) dari daftar aktivitas.
 * Kategori jarak dicocokkan dari ringkasan keseluruhan aktivitas dengan durasi valid (> 0).
 */
export function findPersonalRecords(activities: ActivityRawInput[]): PersonalRecordItem[] {
  if (!activities || !Array.isArray(activities) || activities.length === 0) {
    return [];
  }

  const results: PersonalRecordItem[] = [];

  for (const cat of PR_CATEGORIES) {
    const candidates = activities.filter((a) => {
      const dist = getActivityValue<number>(a, ["distance", "distanceMeters"]) ?? 0;
      const dur = getActivityValue<number>(a, ["duration", "durationSeconds"]) ?? 0;
      return dist >= cat.minDist && dist <= cat.maxDist && dur > 0;
    });

    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const durA = getActivityValue<number>(a, ["duration", "durationSeconds"]) ?? Infinity;
        const durB = getActivityValue<number>(b, ["duration", "durationSeconds"]) ?? Infinity;
        return durA - durB;
      });

      const best = candidates[0];
      const dur = getActivityValue<number>(best, ["duration", "durationSeconds"]) ?? 0;
      const dist = getActivityValue<number>(best, ["distance", "distanceMeters"]) ?? 0;
      results.push(buildPrItem(cat.category, best, dist, dur));
    }
  }

  let longestAct: ActivityRawInput | undefined = undefined;
  let maxDistance = 0;

  for (const a of activities) {
    const dist = getActivityValue<number>(a, ["distance", "distanceMeters"]) ?? 0;
    const dur = getActivityValue<number>(a, ["duration", "durationSeconds"]) ?? 0;
    if (dur > 0 && dist > maxDistance) {
      maxDistance = dist;
      longestAct = a;
    }
  }

  if (longestAct && maxDistance > 0) {
    const dur = getActivityValue<number>(longestAct, ["duration", "durationSeconds"]) ?? 0;
    results.push(buildPrItem("Longest Run", longestAct, maxDistance, dur));
  }

  return results;
}
