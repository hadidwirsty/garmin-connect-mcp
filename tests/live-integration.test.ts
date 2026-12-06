import { beforeAll, describe, expect, it } from "vitest";

import { GarminHttpClient } from "../src/client/garmin-client.js";
import { config } from "../src/config.js";
import { analyzeActivityWindow, findPersonalRecords } from "../src/fit/analytics.js";
import { FitTelemetryParser } from "../src/fit/parser.js";
import { isApiError } from "../src/types/mcp.js";

import type { ApiResult } from "../src/types/mcp.js";

/**
 * Helper asersi live: memeriksa keberhasilan permintaan dan mencetak detail error
 * (errorCode, status HTTP, dan pesan yang sudah disensor) jika terjadi kegagalan.
 */
function assertLiveSuccess<T>(
  res: ApiResult<T>,
  context: string,
): asserts res is { data: T } {
  if ("error" in res && res.error) {
    const errCode = res.errorCode ?? "UNKNOWN_ERROR";
    const status = res.statusCode !== undefined ? String(res.statusCode) : "N/A";
    const msg = res.message ?? "Tanpa pesan error";
    expect.fail(
      `[${context}] Permintaan gagal - errorCode: ${errCode}, status: ${status}, pesan: ${msg}`,
    );
  }
}

describe("Live Running Science Integration", () => {
  beforeAll(() => {
    const apiKey = config.apiKey || process.env.GARMIN_PERSONAL_API_KEY;
    if (!apiKey || apiKey === "test_dummy_garmin_api_key" || apiKey.trim() === "") {
      throw new Error(
        "GARMIN_PERSONAL_API_KEY tidak ditemukan atau masih bernilai dummy/placeholder. " +
        "Pastikan API key asli Garmin Connect telah diset di environment (.env) sebelum menjalankan tes live."
      );
    }
  });

  it("harus mengekstrak Sub-Integer VO2 Max dari aktivitas lari riil Garmin terbaru", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const actList = await client.searchActivities({ activityType: "running", limit: 1 });
    assertLiveSuccess(actList, "searchActivities(running, limit=1)");

    if (Array.isArray(actList.data) && actList.data.length > 0) {
      const latestAct = actList.data[0];
      const fitRes = await client.downloadActivityFit(latestAct.activityId);
      assertLiveSuccess(fitRes, `downloadActivityFit(${latestAct.activityId})`);

      const parsed = FitTelemetryParser.parse(fitRes.data);
      expect(parsed.records.length).toBeGreaterThan(0);
      if (parsed.vo2MaxExact !== undefined) {
        expect(parsed.vo2MaxExact).toBeGreaterThan(15);
        expect(parsed.vo2MaxExact).toBeLessThan(95);
      }
    }
  }, 20000);

  it("harus mengekstrak Personal Records dari riwayat lari riil Garmin", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.searchActivities({ activityType: "running", limit: 30 });
    assertLiveSuccess(res, "searchActivities(running, limit=30)");

    const activities = Array.isArray(res.data) ? res.data : [];
    expect(activities.length).toBeGreaterThan(0);

    const records = findPersonalRecords(activities);
    expect(records.length).toBeGreaterThan(0);
    const longest = records.find((r) => r.category === "Longest Run");
    expect(longest).toBeDefined();
    expect(longest?.distanceMeters).toBeGreaterThan(5000);
  }, 20000);

  it("harus berhasil memanggil getSleepSummariesRange pada rentang 31 hari dan 32 hari tanpa ditolak server", async () => {
    const client = new GarminHttpClient({ isSandbox: false });

    // 1. Rentang 31 hari inklusif (30 September s.d. 30 Oktober 2026): membuktikan request tidak ditolak
    const res31 = await client.getSleepSummariesRange("2026-09-30", "2026-10-30");
    assertLiveSuccess(res31, "getSleepSummariesRange(31 hari)");

    // 2. Rentang 32 hari inklusif (29 September s.d. 30 Oktober 2026): membuktikan otomatis di-chunking dan tidak ditolak
    const res32 = await client.getSleepSummariesRange("2026-09-29", "2026-10-30");
    assertLiveSuccess(res32, "getSleepSummariesRange(32 hari)");

    if (Array.isArray(res32.data)) {
      expect(res32.data.length).toBeGreaterThan(0);
    }
  }, 30000);

  it("harus berhasil memanggil getStepsRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getStepsRange("2026-10-25", "2026-10-27");
    assertLiveSuccess(res, "getStepsRange(pendek)");
    expect(Array.isArray(res.data)).toBe(true);
  }, 20000);

  it("harus berhasil memanggil getHydrationRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getHydrationRange("2026-10-25", "2026-10-27");
    assertLiveSuccess(res, "getHydrationRange(pendek)");
    expect(Array.isArray(res.data)).toBe(true);
  }, 20000);

  it("harus berhasil memanggil getDailySummariesV2 pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getDailySummariesV2("2026-10-25", "2026-10-27");
    assertLiveSuccess(res, "getDailySummariesV2(pendek)");
    expect(res.data).toBeDefined();
    expect(Array.isArray(res.data?.data)).toBe(true);
  }, 20000);

  it("harus berhasil memanggil getWellnessActivitiesRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getWellnessActivitiesRange("2026-10-25", "2026-10-27");
    assertLiveSuccess(res, "getWellnessActivitiesRange(pendek)");
    expect(Array.isArray(res.data)).toBe(true);
  }, 20000);

  it("harus memfilter searchActivities dengan minDistance >= 1000m (minDistanceKm=1)", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.searchActivities({
      activityType: "running",
      minDistance: 1000,
      limit: 5,
    });
    assertLiveSuccess(res, "searchActivities(minDistance=1000)");
    if (Array.isArray(res.data)) {
      expect(res.data.length).toBeGreaterThan(0);
      for (const act of res.data) {
        expect(act.distance).toBeGreaterThanOrEqual(1000);
      }
    }
  }, 20000);

  it("harus mengekstrak nilai VO2 Max yang wajar (20-85) dari file FIT (komparasi API tidak dilakukan)", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    // CATATAN: Komparasi numerik terhadap respons JSON API searchActivities TIDAK dilakukan
    // karena Garmin Connect API publik tidak memproyeksikan properti vO2MaxValue ke dalam payload JSON.
    // Pengujian memverifikasi bahwa filter requiredField=vO2MaxValue mengembalikan aktivitas valid di upstream,
    // dan parsing file FIT berhasil mengekstrak nilai sub-integer VO2 Max yang berada dalam rentang fisiologis wajar (20-85).
    const searchRes = await client.searchActivities({
      activityType: "running",
      requiredField: ["vO2MaxValue"],
      limit: 10,
    });
    assertLiveSuccess(searchRes, "searchActivities(requiredField=vO2MaxValue)");

    expect(searchRes.data.length).toBeGreaterThan(0);
    const candidates = searchRes.data.slice(0, 3);

    for (const act of candidates) {
      const fitRes = await client.downloadActivityFit(act.activityId);
      assertLiveSuccess(fitRes, `downloadActivityFit(${act.activityId})`);

      const parsed = FitTelemetryParser.parse(fitRes.data);
      expect(
        parsed.vo2MaxExact,
        `Aktivitas #${act.activityId} harus memiliki nilai vo2MaxExact terdefinisi dari pesan 140 FIT`,
      ).toBeDefined();

      // Pemeriksaan kewajaran rentang fisiologis manusia (20 - 85 mL/kg/min)
      expect(parsed.vo2MaxExact!).toBeGreaterThanOrEqual(20);
      expect(parsed.vo2MaxExact!).toBeLessThanOrEqual(85);
    }
  }, 30000);

  it("harus menganalisis jendela seluruh aktivitas lari terbaru dan mematuhi seluruh invarian deterministik", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const searchRes = await client.searchActivities({
      activityType: "running",
      limit: 1,
    });
    assertLiveSuccess(searchRes, "searchActivities(running, limit=1)");
    expect(searchRes.data.length).toBeGreaterThan(0);

    const latestAct = searchRes.data[0];

    const [fitRes, detailsRes, zonesRes] = await Promise.all([
      client.downloadActivityFit(latestAct.activityId),
      client.getActivityDetails(latestAct.activityId),
      client.getHeartRateZones(),
    ]);

    assertLiveSuccess(fitRes, `downloadActivityFit(${latestAct.activityId})`);
    assertLiveSuccess(detailsRes, `getActivityDetails(${latestAct.activityId})`);

    const parsed = FitTelemetryParser.parse(fitRes.data);
    expect(parsed.records.length).toBeGreaterThan(0);

    const records = parsed.records;
    const tMin = records[0].timeOffsetSeconds ?? 0;
    const tMax = records[records.length - 1].timeOffsetSeconds ?? 0;
    const durationSeconds = tMax - tMin;
    expect(durationSeconds).toBeGreaterThan(0);

    const zonesData = isApiError(zonesRes) ? undefined : zonesRes.data;

    // Analisis jendela = seluruh aktivitas dengan 3 segmen
    const windowResult = analyzeActivityWindow(records, {
      activityId: latestAct.activityId,
      startOffsetSeconds: tMin,
      durationSeconds,
      segments: 3,
      heartRateZones: zonesData,
    });

    // 1. Invarian: jumlah jarak segmen == jarak total jendela (toleransi kecil pembulatan)
    const sumSegmentDist = windowResult.segments.reduce((acc, s) => acc + s.distanceMeters, 0);
    expect(Math.abs(sumSegmentDist - windowResult.metrics.distanceMeters)).toBeLessThanOrEqual(0.5);

    // 2. Invarian: jumlah detik semua zona + unrecordedSeconds == durasi jendela
    const sumZoneSeconds = windowResult.timeInHrZones.reduce((acc, z) => acc + z.timeSeconds, 0);
    expect(sumZoneSeconds + windowResult.unrecordedSeconds).toBe(durationSeconds);

    // 3. Invarian: HR rata-rata di antara HR terendah dan tertinggi pada sampel aktif
    const activeHrSamples = records
      .filter((p) => p.heartRate !== undefined && p.heartRate > 0)
      .map((p) => p.heartRate!);
    if (activeHrSamples.length > 0) {
      const minObservedHr = Math.min(...activeHrSamples);
      const maxObservedHr = Math.max(...activeHrSamples);
      expect(windowResult.metrics.averageHeartRate).toBeGreaterThanOrEqual(minObservedHr);
      expect(windowResult.metrics.averageHeartRate).toBeLessThanOrEqual(maxObservedHr);
    }

    // 4. Invarian: jarak total sesuai jarak dari getActivityDetails dalam batas toleransi ketat (1%)
    const detailsObj = (detailsRes.data ?? {}) as unknown as Record<string, unknown>;
    const summaryDTO = (detailsObj.summaryDTO ?? {}) as Record<string, unknown>;
    const detailsDistance = Number(detailsObj.distance ?? summaryDTO.distance ?? latestAct.distance);
    expect(Number.isFinite(detailsDistance)).toBe(true);

    const windowDistance = windowResult.metrics.distanceMeters;
    const distDiff = Math.abs(windowDistance - detailsDistance);
    const maxAllowedDiff = detailsDistance * 0.01; // toleransi ketat 1%
    expect(
      distDiff,
      `Selisih jarak (${distDiff.toFixed(2)}m) melebihi batas 1% (${maxAllowedDiff.toFixed(2)}m) dari total lari`,
    ).toBeLessThanOrEqual(maxAllowedDiff);
  }, 30000);
});
