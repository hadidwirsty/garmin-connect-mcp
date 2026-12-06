import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  countInclusiveDays,
  fetchChunkedRange,
  mergeBodyBatteryReports,
  mergeDailyHydration,
  mergeDailySummariesV2,
  mergeHrvRangeData,
  mergeSleepSummaries,
  mergeStepsDailyStats,
  mergeStressRange,
  mergeWeightRangeData,
  mergeWellnessActivitiesRange,
  parseUtcDate,
  RANGE_LIMITS,
  splitDateRange,
} from "../src/client/range.js";

import type {
  GarminBodyBatteryReports,
  GarminDailyHydration,
  GarminDailySummariesV2Response,
  GarminHrvRangeData,
  GarminSleepSummaryItem,
  GarminStepsDailyStat,
  GarminStressRangeItem,
  GarminWeightRangeData,
  GarminWellnessActivitySummary,
} from "../src/types/garmin-api.js";

describe("Range Helper & Chunking Engine (TDD)", () => {
  describe("1. splitDateRange & UTC Date Arithmetic", () => {
    it("harus menangani kasus rentang tepat di batas (mis. 28 hari -> 1 chunk)", () => {
      // 2026-10-01 s.d. 2026-10-28 = 28 hari inklusif
      const chunks = splitDateRange("2026-10-01", "2026-10-28", 28);
      expect(chunks).toEqual([
        { startDate: "2026-10-01", endDate: "2026-10-28" },
      ]);
    });

    it("harus menangani kasus batas + 1 (mis. 29 hari dengan batas 28 -> 2 chunks)", () => {
      // 2026-10-01 s.d. 2026-10-29 = 29 hari inklusif
      const chunks = splitDateRange("2026-10-01", "2026-10-29", 28);
      expect(chunks).toEqual([
        { startDate: "2026-10-01", endDate: "2026-10-28" },
        { startDate: "2026-10-29", endDate: "2026-10-29" },
      ]);
      expect(countInclusiveDays(chunks[0].startDate, chunks[0].endDate)).toBe(28);
      expect(countInclusiveDays(chunks[1].startDate, chunks[1].endDate)).toBe(1);
    });

    it("harus menangani rentang satu hari / hari yang sama (start === end -> 1 chunk)", () => {
      const chunks = splitDateRange("2026-10-15", "2026-10-15", 28);
      expect(chunks).toEqual([
        { startDate: "2026-10-15", endDate: "2026-10-15" },
      ]);
      expect(countInclusiveDays("2026-10-15", "2026-10-15")).toBe(1);
    });

    it("harus melempar error jika start > end", () => {
      expect(() => splitDateRange("2026-10-20", "2026-10-10", 28)).toThrow(
        "startDate (2026-10-20) tidak boleh lebih besar dari endDate (2026-10-10)",
      );
    });

    it("harus melempar error jika maxDays < 1", () => {
      expect(() => splitDateRange("2026-10-01", "2026-10-05", 0)).toThrow(
        "maxDays harus bernilai minimal 1 hari",
      );
    });

    it("harus memecah dengan benar saat melintasi pergantian bulan", () => {
      // 2026-01-20 s.d. 2026-02-15 = 27 hari inklusif
      const chunks = splitDateRange("2026-01-20", "2026-02-15", 10);
      expect(chunks).toEqual([
        { startDate: "2026-01-20", endDate: "2026-01-29" },
        { startDate: "2026-01-30", endDate: "2026-02-08" },
        { startDate: "2026-02-09", endDate: "2026-02-15" },
      ]);
      expect(countInclusiveDays("2026-01-20", "2026-01-29")).toBe(10);
      expect(countInclusiveDays("2026-01-30", "2026-02-08")).toBe(10);
      expect(countInclusiveDays("2026-02-09", "2026-02-15")).toBe(7);
    });

    it("harus menghitung tanggal kabisat (leap year) secara akurat", () => {
      // 2024 adalah tahun kabisat (Februari memiliki 29 hari)
      const chunks = splitDateRange("2024-02-27", "2024-03-02", 2);
      expect(chunks).toEqual([
        { startDate: "2024-02-27", endDate: "2024-02-28" },
        { startDate: "2024-02-29", endDate: "2024-03-01" },
        { startDate: "2024-03-02", endDate: "2024-03-02" },
      ]);
    });

    it("harus melempar error pada format tanggal tidak valid", () => {
      expect(() => parseUtcDate("2026-02-30")).toThrow("Nilai kalender tanggal tidak valid");
      expect(() => parseUtcDate("invalid-date")).toThrow("Format tanggal tidak valid");
    });
  });

  describe("2. Tes Paritas Batas RANGE_LIMITS vs OpenAPI Spec", () => {
    const specPath = path.resolve(process.cwd(), "docs/openapi.json");
    const rawSpec = fs.readFileSync(specPath, "utf-8");
    const openApiDoc = JSON.parse(rawSpec) as {
      paths: Record<string, { get?: { description?: string } }>;
    };

    it("setiap endpoint RANGE_LIMITS bersumber 'spec' harus cocok dengan teks persis di OpenAPI description", () => {
      for (const [endpoint, config] of Object.entries(RANGE_LIMITS)) {
        if (config.source !== "spec") continue;

        const pathItem = openApiDoc.paths[endpoint];
        expect(
          pathItem,
          `Endpoint ${endpoint} tercatat bersumber 'spec' di RANGE_LIMITS tetapi tidak ada di openapi.json!`,
        ).toBeDefined();

        const desc = pathItem?.get?.description ?? "";
        const match = desc.match(/up to a maximum of (\d+)\s*(days|day|year|years)/i);

        expect(
          match,
          `Deskripsi endpoint ${endpoint} tidak memuat kalimat 'up to a maximum of N days|year': "${desc}"`,
        ).not.toBeNull();

        let expectedDays = Number(match![1]);
        const unit = match![2].toLowerCase();
        if (unit.startsWith("year")) {
          expectedDays = expectedDays * 365;
        }

        expect(
          config.maxDays,
          `Paritas gagal untuk ${endpoint}: RANGE_LIMITS bernilai ${config.maxDays}, tetapi spec resmi menyatakan ${expectedDays} hari.`,
        ).toBe(expectedDays);
      }
    });
  });

  describe("3. fetchChunkedRange Execution & Serialization", () => {
    it("harus melakukan 1 panggilan jika rentang berada di bawah atau sama dengan batas", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        data: [{ calendarDate: "2026-10-01", sleepTimeSeconds: 28000 }],
      });

      const res = await fetchChunkedRange<GarminSleepSummaryItem[]>({
        endpoint: "/sleep-service/sleep/dailySleepSummariesByDate",
        startDate: "2026-10-01",
        endDate: "2026-10-20", // 20 hari <= 31 hari
        fetchFn: mockFetch,
        mergeFn: mergeSleepSummaries,
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith("2026-10-01", "2026-10-20");
      expect(res).toEqual({
        data: [{ calendarDate: "2026-10-01", sleepTimeSeconds: 28000 }],
      });
    });

    it("harus memanggil chunks secara serial (berurutan) dan menggabungkan hasilnya", async () => {
      const executionOrder: string[] = [];

      const mockFetch = vi.fn().mockImplementation(async (start: string, end: string) => {
        executionOrder.push(`start:${start}`);
        // Simulasi latensi async
        await new Promise((resolve) => setTimeout(resolve, 10));
        executionOrder.push(`end:${start}`);
        return {
          data: [{ calendarDate: start, sleepTimeSeconds: 25000 }],
        };
      });

      // 60 hari dengan batas 31 -> 2 chunks (31 hari + 29 hari)
      const res = await fetchChunkedRange<GarminSleepSummaryItem[]>({
        endpoint: "/sleep-service/sleep/dailySleepSummariesByDate",
        startDate: "2026-09-01",
        endDate: "2026-10-30",
        fetchFn: mockFetch,
        mergeFn: mergeSleepSummaries,
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(mockFetch).toHaveBeenNthCalledWith(1, "2026-09-01", "2026-10-01");
      expect(mockFetch).toHaveBeenNthCalledWith(2, "2026-10-02", "2026-10-30");

      // Verifikasi eksekusi benar-benar serial (chunk kedua tidak dimulai sebelum chunk pertama selesai)
      expect(executionOrder).toEqual([
        "start:2026-09-01",
        "end:2026-09-01",
        "start:2026-10-02",
        "end:2026-10-02",
      ]);

      expect("data" in res && res.data.length).toBe(2);
    });

    it("harus menghentikan pemanggilan dan mengembalikan ApiError bila salah satu chunk gagal", async () => {
      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          data: [{ calendarDate: "2026-09-01" }],
        })
        .mockResolvedValueOnce({
          error: true,
          statusCode: 500,
          message: "Garmin Internal Server Error",
        });

      const res = await fetchChunkedRange<GarminSleepSummaryItem[]>({
        endpoint: "/sleep-service/sleep/dailySleepSummariesByDate",
        startDate: "2026-09-01",
        endDate: "2026-10-30", // 2 chunks
        fetchFn: mockFetch,
        mergeFn: mergeSleepSummaries,
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
      expect(res).toEqual({
        error: true,
        statusCode: 500,
        message: "Garmin Internal Server Error",
      });
    });

    it("harus menolak request tanpa memanggil API bila startDate > endDate", async () => {
      const mockFetch = vi.fn();
      const res = await fetchChunkedRange({
        endpoint: "/any",
        startDate: "2026-10-20",
        endDate: "2026-10-10",
        fetchFn: mockFetch,
        mergeFn: (x) => x,
      });

      expect(mockFetch).not.toHaveBeenCalled();
      expect("error" in res && res.error).toBe(true);
      expect("message" in res && res.message).toContain("tidak boleh lebih besar");
    });
  });

  describe("4. Adaptive Bisecting Fallback", () => {
    it("harus membelah rentang menjadi 2 saat menerima HTTP 400 dan mode adaptive aktif", async () => {
      // Skenario: rentang 4 hari (2026-10-01 s.d. 2026-10-04) gagal HTTP 400 pada level penuh,
      // tetapi berhasil saat dipecah menjadi 2 hari + 2 hari
      const mockFetch = vi.fn().mockImplementation(async (start: string, end: string) => {
        if (start === "2026-10-01" && end === "2026-10-04") {
          return { error: true, statusCode: 400, message: "Date range too large" };
        }
        return {
          data: {
            userProfilePk: 123,
            hrvSummaries: [{ calendarDate: start, lastNightAvg: 55 }],
          },
        };
      });

      const res = await fetchChunkedRange<GarminHrvRangeData>({
        endpoint: "/hrv-service/hrv/daily/{fromDate}/{toDate}",
        startDate: "2026-10-01",
        endDate: "2026-10-04",
        adaptive: true,
        fetchFn: mockFetch,
        mergeFn: mergeHrvRangeData,
      });

      // 1 request gagal (4 hari) -> split 2 sub-chunks (2 hari + 2 hari) -> 2 request sukses
      expect(mockFetch).toHaveBeenCalledTimes(3);
      expect(mockFetch).toHaveBeenNthCalledWith(1, "2026-10-01", "2026-10-04");
      expect(mockFetch).toHaveBeenNthCalledWith(2, "2026-10-01", "2026-10-02");
      expect(mockFetch).toHaveBeenNthCalledWith(3, "2026-10-03", "2026-10-04");

      expect("data" in res && res.data.hrvSummaries?.length).toBe(2);
    });

    it("endpoint adaptive harus mencoba rentang penuh lebih dulu tanpa pra-pemecahan bila server menerima", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        data: {
          userProfilePk: 101,
          hrvSummaries: [{ calendarDate: "2026-01-01", lastNightAvg: 60 }],
        },
      });

      // Rentang 90 hari pada endpoint adaptive
      const res = await fetchChunkedRange<GarminHrvRangeData>({
        endpoint: "/hrv-service/hrv/daily/{fromDate}/{toDate}",
        startDate: "2026-01-01",
        endDate: "2026-03-31", // 90 hari
        adaptive: true,
        fetchFn: mockFetch,
        mergeFn: mergeHrvRangeData,
      });

      // Karena server tidak merespons 400, harus memanggil tepat 1 kali untuk seluruh rentang
      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledWith("2026-01-01", "2026-03-31");
      expect("data" in res && res.data.userProfilePk).toBe(101);
    });

    it("tidak boleh membelah jika rentang sudah 1 hari dan tetap mengembalikan HTTP 400", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        error: true,
        statusCode: 400,
        message: "Invalid query parameter",
      });

      const res = await fetchChunkedRange({
        endpoint: "/hrv-service/hrv/daily/{fromDate}/{toDate}",
        startDate: "2026-10-01",
        endDate: "2026-10-01", // 1 hari
        adaptive: true,
        fetchFn: mockFetch,
        mergeFn: (x) => x[0],
      });

      expect(mockFetch).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        error: true,
        statusCode: 400,
        message: "Invalid query parameter",
      });
    });
  });

  describe("5. Merge Helpers & Aggregate Recalculation", () => {
    it("mergeWeightRangeData harus mempertahankan totalAverage asli dari server untuk 1 chunk tunggal (unchunked)", () => {
      const singleChunk: GarminWeightRangeData = {
        totalAverage: {
          weight: 71.25,
          bmi: 22.4,
          bodyFat: 14.5,
        },
        previousDateWeight: 69.5,
        nextDateWeight: 70.5,
        dailyWeightSummaries: [
          { calendarDate: "2026-10-01", weight: 70.0 },
          { calendarDate: "2026-10-02", weight: 71.0 },
        ],
      };

      const merged = mergeWeightRangeData([singleChunk]);
      expect(merged).toEqual(singleChunk);
      expect(merged.totalAverage).toEqual({
        weight: 71.25,
        bmi: 22.4,
        bodyFat: 14.5,
      });
    });

    it("mergeWeightRangeData harus menyertakan penanda eksplisit aggregatesAvailable: false jika rentang terpecah menjadi multi-chunk", () => {
      const chunk1: GarminWeightRangeData = {
        totalAverage: { weight: 70.0 },
        previousDateWeight: 69.5,
        nextDateWeight: 70.5,
        dailyWeightSummaries: [
          { calendarDate: "2026-10-01", weight: 70.0 },
          { calendarDate: "2026-10-02", weight: 71.0 },
        ],
      };

      const chunk2: GarminWeightRangeData = {
        totalAverage: { weight: 73.0 },
        previousDateWeight: 71.0,
        nextDateWeight: 74.0,
        dailyWeightSummaries: [
          { calendarDate: "2026-10-03", weight: 72.0 },
          { calendarDate: "2026-10-04", weight: 73.0 },
        ],
      };

      const merged = mergeWeightRangeData([chunk1, chunk2]);

      expect(merged.dailyWeightSummaries?.length).toBe(4);
      // Field totalAverage wajib tidak diset, digantikan oleh penanda eksplisit
      expect(merged.totalAverage).toBeUndefined();
      expect(merged.aggregatesAvailable).toBe(false);
      expect(merged.aggregatesNote).toContain("Agregat tidak tersedia untuk rentang yang dipecah");

      // Verifikasi penanda eksplisit tetap muncul setelah serialisasi JSON.stringify
      const stringified = JSON.stringify(merged);
      const parsedJson = JSON.parse(stringified);
      expect(parsedJson.aggregatesAvailable).toBe(false);
      expect(parsedJson.aggregatesNote).toBe(
        "Agregat tidak tersedia untuk rentang yang dipecah / Aggregates not available for chunked ranges",
      );

      // previousDateWeight dari chunk pertama
      expect(merged.previousDateWeight).toBe(69.5);
      // nextDateWeight dari chunk terakhir
      expect(merged.nextDateWeight).toBe(74.0);
    });

    it("mergeBodyBatteryReports harus mendeduplikasi dan mengurutkan berdasarkan tanggal", () => {
      const chunk1: GarminBodyBatteryReports = [
        { date: "2026-10-02", charged: 60, drained: 50 },
        { date: "2026-10-01", charged: 70, drained: 55 },
      ];
      const chunk2: GarminBodyBatteryReports = [
        { date: "2026-10-02", charged: 60, drained: 50 }, // duplikat
        { date: "2026-10-03", charged: 80, drained: 65 },
      ];

      const merged = mergeBodyBatteryReports([chunk1, chunk2]);
      expect(merged.map((m) => m.date)).toEqual(["2026-10-01", "2026-10-02", "2026-10-03"]);
    });

    it("mergeHrvRangeData harus mempertahankan userProfilePk dan mengurutkan ringkasan HRV", () => {
      const chunk1: GarminHrvRangeData = {
        userProfilePk: 9999,
        hrvSummaries: [{ calendarDate: "2026-10-02", lastNightAvg: 58 }],
      };
      const chunk2: GarminHrvRangeData = {
        hrvSummaries: [{ calendarDate: "2026-10-01", lastNightAvg: 62 }],
      };

      const merged = mergeHrvRangeData([chunk1, chunk2]);
      expect(merged.userProfilePk).toBe(9999);
      expect(merged.hrvSummaries?.map((s) => s.calendarDate)).toEqual([
        "2026-10-01",
        "2026-10-02",
      ]);
    });

    it("mergeStressRange harus mengurutkan data stres harian berdasarkan kalender", () => {
      const chunk1: GarminStressRangeItem[] = [
        { calendarDate: "2026-10-05", averageStressLevel: 25 },
      ];
      const chunk2: GarminStressRangeItem[] = [
        { calendarDate: "2026-10-04", averageStressLevel: 30 },
      ];

      const merged = mergeStressRange([chunk1, chunk2]);
      expect(merged.map((s) => s.calendarDate)).toEqual(["2026-10-04", "2026-10-05"]);
    });
  });

  describe("4. Fase 2: Perbaikan Adaptive Bisection, Fail-Fast maxRequests & Merge Helpers", () => {
    it("TIDAK boleh memicu adaptive bisection saat menerima NETWORK_ERROR (statusCode undefined)", async () => {
      const fetchFn = vi.fn().mockResolvedValue({
        error: true,
        errorCode: "NETWORK_ERROR",
        message: "Connection timed out",
      });

      const res = await fetchChunkedRange({
        endpoint: "/hrv-service/hrv/daily/{fromDate}/{toDate}",
        startDate: "2026-09-01",
        endDate: "2026-10-31",
        adaptive: true,
        fetchFn,
        mergeFn: mergeHrvRangeData,
      });

      expect("error" in res && res.error).toBe(true);
      expect(fetchFn).toHaveBeenCalledTimes(1);
    });

    it("harus fail-fast dengan 0 request jika jumlah chunk awal melebihi maxRequests", async () => {
      const fetchFn = vi.fn();

      const res = await fetchChunkedRange({
        endpoint: "/usersummary-service/stats/steps/daily/{startDate}/{endDate}",
        startDate: "2024-01-01",
        endDate: "2026-09-27", // 1001 hari (> 20 * 28 = 560 hari)
        maxDays: 28,
        maxRequests: 20,
        fetchFn,
        mergeFn: mergeStepsDailyStats,
      });

      expect("error" in res && res.error).toBe(true);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("mergeStepsDailyStats, mergeDailyHydration, mergeDailySummariesV2, dan mergeWellnessActivitiesRange harus mendeduplikasi dan mengurutkan", () => {
      const steps1: GarminStepsDailyStat[] = [
        { calendarDate: "2026-10-02", totalSteps: 9000 },
      ];
      const steps2: GarminStepsDailyStat[] = [
        { calendarDate: "2026-10-02", totalSteps: 9000 },
        { calendarDate: "2026-10-01", totalSteps: 7500 },
      ];
      expect(mergeStepsDailyStats([steps1, steps2]).map((s) => s.calendarDate)).toEqual([
        "2026-10-01",
        "2026-10-02",
      ]);

      const hyd1: GarminDailyHydration[] = [{ calendarDate: "2026-10-03", valueInML: 2200 }];
      const hyd2: GarminDailyHydration[] = [
        { calendarDate: "2026-10-01", valueInML: 1800 },
        { calendarDate: "2026-10-03", valueInML: 2200 },
      ];
      expect(mergeDailyHydration([hyd1, hyd2]).map((h) => h.calendarDate)).toEqual([
        "2026-10-01",
        "2026-10-03",
      ]);

      const sum1: GarminDailySummariesV2Response = {
        data: [{ calendarDate: "2026-10-02" }],
      };
      const sum2: GarminDailySummariesV2Response = {
        data: [
          { calendarDate: "2026-10-01" },
          { calendarDate: "2026-10-02" },
        ],
      };
      expect(mergeDailySummariesV2([sum1, sum2]).data?.map((d) => d.calendarDate)).toEqual([
        "2026-10-01",
        "2026-10-02",
      ]);

      const act1: GarminWellnessActivitySummary[] = [
        { activityUuid: "u2", calendarDate: "2026-10-02", startTimestampGMT: "2026-10-02T05:30:00" },
      ];
      const act2: GarminWellnessActivitySummary[] = [
        { activityUuid: "u1", calendarDate: "2026-10-01", startTimestampGMT: "2026-10-01T05:30:00" },
        { activityUuid: "u2", calendarDate: "2026-10-02", startTimestampGMT: "2026-10-02T05:30:00" },
      ];
      expect(mergeWellnessActivitiesRange([act1, act2]).map((a) => a.activityUuid)).toEqual([
        "u1",
        "u2",
      ]);
    });
  });
});
