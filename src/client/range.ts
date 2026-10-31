/**
 * Helper modul chunking rentang tanggal dan rekursif adaptive bisecting
 * untuk Garmin Connect Personal API (OpenAPI 3.0.1).
 */

import { GARMIN_ENDPOINTS } from "./endpoints.js";
import { isApiError } from "../types/mcp.js";

import type {
  GarminBodyBatteryReports,
  GarminHrvRangeData,
  GarminSleepSummaryItem,
  GarminStressRangeItem,
  GarminWeightRangeData,
} from "../types/garmin-api.js";
import type { ApiResult } from "../types/mcp.js";

export interface DateRangeChunk {
  startDate: string;
  endDate: string;
}

export interface RangeLimitConfig {
  maxDays: number;
  source: "spec" | "adaptive";
  description?: string;
}

/**
 * Batas maksimum hari per endpoint rentang tanggal Garmin API.
 * "spec": Angka batas definitif dari kalimat 'up to a maximum of N days|year' pada OpenAPI get.description.
 * "adaptive": Tidak tercantum di spec; menggunakan chunking adaptif dengan bisecting fallback saat HTTP 400.
 */
export const RANGE_LIMITS: Record<string, RangeLimitConfig> = {
  [GARMIN_ENDPOINTS.SLEEP_SUMMARIES_RANGE]: {
    maxDays: 31,
    source: "spec",
    description: "Retrieves daily sleep summaries data for a date range, up to a maximum of 31 days.",
  },
  [GARMIN_ENDPOINTS.BODY_BATTERY]: {
    maxDays: 31,
    source: "spec",
    description: "Returns daily Body Battery reports for a date range, up to a maximum of 31 days.",
  },
  [GARMIN_ENDPOINTS.STRESS_RANGE]: {
    maxDays: 28,
    source: "spec",
    description: "Get daily stress data for a date range, up to a maximum of 28 days.",
  },
  [GARMIN_ENDPOINTS.HRV_RANGE]: {
    maxDays: 28,
    source: "adaptive",
    description: "Adaptive bisecting fallback untuk endpoint HRV range tanpa batas hari eksplisit di spec.",
  },
  [GARMIN_ENDPOINTS.WEIGHT_RANGE]: {
    maxDays: 30,
    source: "adaptive",
    description: "Adaptive bisecting fallback untuk endpoint weight range tanpa batas hari eksplisit di spec.",
  },
};

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const ONE_DAY_MS = 86_400_000; // 24 * 60 * 60 * 1000

/**
 * Mengurai string 'YYYY-MM-DD' ke epoch milliseconds UTC murni (tanpa timezone lokal).
 */
export function parseUtcDate(dateStr: string): number {
  if (!DATE_REGEX.test(dateStr)) {
    throw new Error(`Format tanggal tidak valid: '${dateStr}', diharapkan format 'YYYY-MM-DD'.`);
  }
  const [yearStr, monthStr, dayStr] = dateStr.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new Error(`Nilai kalender tanggal tidak valid: '${dateStr}'.`);
  }
  return date.getTime();
}

/**
 * Memformat epoch milliseconds UTC ke string 'YYYY-MM-DD'.
 */
export function formatUtcDate(epochMs: number): string {
  const d = new Date(epochMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

/**
 * Menghitung selisih hari secara INKLUSIF: (end - start + 1).
 */
export function countInclusiveDays(start: string, end: string): number {
  const startMs = parseUtcDate(start);
  const endMs = parseUtcDate(end);
  if (startMs > endMs) {
    throw new Error(`startDate (${start}) tidak boleh lebih besar dari endDate (${end}).`);
  }
  return Math.round((endMs - startMs) / ONE_DAY_MS) + 1;
}

/**
 * Memecah rentang tanggal menjadi chunks berurutan dengan batas maxDays INKLUSIF.
 */
export function splitDateRange(start: string, end: string, maxDays: number): DateRangeChunk[] {
  if (maxDays < 1) {
    throw new Error(`maxDays harus bernilai minimal 1 hari, diterima: ${maxDays}.`);
  }
  const startMs = parseUtcDate(start);
  const endMs = parseUtcDate(end);
  if (startMs > endMs) {
    throw new Error(`startDate (${start}) tidak boleh lebih besar dari endDate (${end}).`);
  }

  const chunks: DateRangeChunk[] = [];
  let curStartMs = startMs;

  while (curStartMs <= endMs) {
    const curEndMs = Math.min(curStartMs + (maxDays - 1) * ONE_DAY_MS, endMs);
    chunks.push({
      startDate: formatUtcDate(curStartMs),
      endDate: formatUtcDate(curEndMs),
    });
    curStartMs = curEndMs + ONE_DAY_MS;
  }

  return chunks;
}

// ============================================================================
// MERGE FUNCTIONS PER ENDPOINT (Menjaga integritas bentuk data asli)
// ============================================================================

export function mergeSleepSummaries(
  chunks: GarminSleepSummaryItem[][],
): GarminSleepSummaryItem[] {
  const seenDates = new Set<string>();
  const merged: GarminSleepSummaryItem[] = [];

  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    for (const item of chunk) {
      if (item && item.calendarDate && !seenDates.has(item.calendarDate)) {
        seenDates.add(item.calendarDate);
        merged.push(item);
      }
    }
  }

  return merged.sort((a, b) => a.calendarDate.localeCompare(b.calendarDate));
}

export function mergeBodyBatteryReports(
  chunks: GarminBodyBatteryReports[],
): GarminBodyBatteryReports {
  const seenDates = new Set<string>();
  const merged: GarminBodyBatteryReports = [];

  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    for (const item of chunk) {
      if (item && item.date && !seenDates.has(item.date)) {
        seenDates.add(item.date);
        merged.push(item);
      }
    }
  }

  return merged.sort((a, b) => a.date.localeCompare(b.date));
}

export function mergeStressRange(
  chunks: GarminStressRangeItem[][],
): GarminStressRangeItem[] {
  const seenDates = new Set<string>();
  const merged: GarminStressRangeItem[] = [];

  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    for (const item of chunk) {
      if (item && item.calendarDate && !seenDates.has(item.calendarDate)) {
        seenDates.add(item.calendarDate);
        merged.push(item);
      }
    }
  }

  return merged.sort((a, b) => a.calendarDate.localeCompare(b.calendarDate));
}

export function mergeHrvRangeData(
  chunks: GarminHrvRangeData[],
): GarminHrvRangeData {
  let userProfilePk: number | undefined = undefined;
  const seenDates = new Set<string>();
  const allSummaries: NonNullable<GarminHrvRangeData["hrvSummaries"]> = [];

  for (const chunk of chunks) {
    if (!chunk) continue;
    if (userProfilePk === undefined && chunk.userProfilePk !== undefined) {
      userProfilePk = chunk.userProfilePk;
    }
    if (Array.isArray(chunk.hrvSummaries)) {
      for (const item of chunk.hrvSummaries) {
        if (item && item.calendarDate && !seenDates.has(item.calendarDate)) {
          seenDates.add(item.calendarDate);
          allSummaries.push(item);
        }
      }
    }
  }

  allSummaries.sort((a, b) => a.calendarDate.localeCompare(b.calendarDate));

  return {
    userProfilePk,
    hrvSummaries: allSummaries,
  };
}

export function mergeWeightRangeData(
  chunks: GarminWeightRangeData[],
): GarminWeightRangeData {
  let previousDateWeight: number | undefined = undefined;
  let nextDateWeight: number | undefined = undefined;
  const seenDates = new Set<string>();
  const allSummaries: NonNullable<GarminWeightRangeData["dailyWeightSummaries"]> = [];

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    if (!chunk) continue;

    // Previous date weight diambil dari chunk paling awal
    if (previousDateWeight === undefined && chunk.previousDateWeight !== undefined) {
      previousDateWeight = chunk.previousDateWeight;
    }
    // Next date weight diambil dari chunk paling akhir yang memiliki nilai
    if (chunk.nextDateWeight !== undefined) {
      nextDateWeight = chunk.nextDateWeight;
    }

    if (Array.isArray(chunk.dailyWeightSummaries)) {
      for (const item of chunk.dailyWeightSummaries) {
        if (item && item.calendarDate && !seenDates.has(item.calendarDate)) {
          seenDates.add(item.calendarDate);
          allSummaries.push(item);
        }
      }
    }
  }

  allSummaries.sort((a, b) => a.calendarDate.localeCompare(b.calendarDate));

  // Hitung ulang totalAverage dari seluruh data harian yang tergabung
  // untuk mempertahankan kebenaran matematis (bukan rata-rata dari rata-rata).
  const validWeights = allSummaries
    .map((s) => s.weight)
    .filter((w): w is number => typeof w === "number" && !Number.isNaN(w));

  const totalAverage =
    validWeights.length > 0
      ? Math.round(
          (validWeights.reduce((acc, val) => acc + val, 0) / validWeights.length) * 100,
        ) / 100
      : undefined;

  return {
    totalAverage,
    previousDateWeight,
    nextDateWeight,
    dailyWeightSummaries: allSummaries,
  };
}

// ============================================================================
// CHUNKED RANGE FETCHER WITH ADAPTIVE BISECTING FALLBACK
// ============================================================================

export interface FetchChunkedRangeOptions<T> {
  endpoint: string;
  startDate: string;
  endDate: string;
  maxDays?: number;
  fetchFn: (chunkStart: string, chunkEnd: string) => Promise<ApiResult<T>>;
  mergeFn: (results: T[]) => T;
  adaptive?: boolean;
  maxDepth?: number;
  maxRequests?: number;
}

/**
 * Mengambil data rentang tanggal dengan membagi rentang ke dalam potongan berurutan (serial),
 * dan melakukan adaptive bisecting bila server mengembalikan HTTP 400 pada rentang > 1 hari.
 */
export async function fetchChunkedRange<T>(
  options: FetchChunkedRangeOptions<T>,
): Promise<ApiResult<T>> {
  const {
    endpoint,
    startDate,
    endDate,
    maxDays: overrideMaxDays,
    fetchFn,
    mergeFn,
    adaptive = false,
    maxDepth = 4,
    maxRequests = 20,
  } = options;

  // 1. Validasi format tanggal awal dan akhir
  try {
    const startMs = parseUtcDate(startDate);
    const endMs = parseUtcDate(endDate);
    if (startMs > endMs) {
      return {
        error: true,
        message: `startDate (${startDate}) tidak boleh lebih besar dari endDate (${endDate}).`,
      };
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      error: true,
      message: msg,
    };
  }

  // 2. Tentukan batas chunking
  const limit = overrideMaxDays ?? RANGE_LIMITS[endpoint]?.maxDays ?? 28;
  const initialChunks = splitDateRange(startDate, endDate, limit);

  let totalRequests = 0;
  const collectedChunks: T[] = [];

  // Helper rekursif untuk adaptive bisecting saat menerima status 400
  async function fetchWithAdaptive(
    start: string,
    end: string,
    depth: number,
  ): Promise<ApiResult<T>> {
    if (totalRequests >= maxRequests) {
      return {
        error: true,
        message: `Batas maksimum pemanggilan API (${maxRequests} request) terlampaui saat chunking rentang ${startDate} s.d. ${endDate}.`,
      };
    }

    totalRequests++;
    const res = await fetchFn(start, end);

    if (!isApiError(res)) {
      return res;
    }

    // Jika terjadi error HTTP 400, mode adaptive aktif, rentang > 1 hari, dan belum mencapai maxDepth:
    const days = countInclusiveDays(start, end);
    const isBadRange = res.statusCode === 400 || (res.statusCode === undefined && depth < maxDepth);

    if (adaptive && isBadRange && days > 1 && depth < maxDepth) {
      const startMs = parseUtcDate(start);
      const halfDays = Math.floor(days / 2);
      const midEndMs = startMs + (halfDays - 1) * ONE_DAY_MS;
      const midStartMs = midEndMs + ONE_DAY_MS;

      const leftStart = start;
      const leftEnd = formatUtcDate(midEndMs);
      const rightStart = formatUtcDate(midStartMs);
      const rightEnd = end;

      const leftRes = await fetchWithAdaptive(leftStart, leftEnd, depth + 1);
      if (isApiError(leftRes)) return leftRes;

      const rightRes = await fetchWithAdaptive(rightStart, rightEnd, depth + 1);
      if (isApiError(rightRes)) return rightRes;

      return {
        data: mergeFn([leftRes.data, rightRes.data]),
      };
    }

    return res;
  }

  // 3. Eksekusi pemanggilan setiap chunk secara serial (berurutan tanpa paralel)
  for (const chunk of initialChunks) {
    const result = await fetchWithAdaptive(chunk.startDate, chunk.endDate, 0);
    if (isApiError(result)) {
      return result;
    }
    collectedChunks.push(result.data);
  }

  // 4. Gabungkan hasil menggunakan fungsi merge per-endpoint
  return {
    data: mergeFn(collectedChunks),
  };
}
