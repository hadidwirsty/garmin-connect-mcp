import { beforeAll, describe, expect, it } from "vitest";

import { GarminHttpClient } from "../src/client/garmin-client.js";
import { config } from "../src/config.js";
import { findPersonalRecords } from "../src/fit/analytics.js";
import { FitTelemetryParser } from "../src/fit/parser.js";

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
    expect("error" in actList && actList.error).toBeFalsy();

    if (!("error" in actList) && Array.isArray(actList.data) && actList.data.length > 0) {
      const latestAct = actList.data[0];
      const fitRes = await client.downloadActivityFit(latestAct.activityId);

      expect("error" in fitRes && fitRes.error).toBeFalsy();
      if (!("error" in fitRes) || !fitRes.error) {
        const parsed = FitTelemetryParser.parse(fitRes.data);
        expect(parsed.records.length).toBeGreaterThan(0);
        if (parsed.vo2MaxExact !== undefined) {
          expect(parsed.vo2MaxExact).toBeGreaterThan(15);
          expect(parsed.vo2MaxExact).toBeLessThan(95);
        }
      }
    }
  }, 20000);

  it("harus mengekstrak Personal Records dari riwayat lari riil Garmin", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.searchActivities({ activityType: "running", limit: 30 });

    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res) || !res.error) {
      const activities = Array.isArray(res.data) ? res.data : [];
      expect(activities.length).toBeGreaterThan(0);

      const records = findPersonalRecords(activities);
      expect(records.length).toBeGreaterThan(0);
      const longest = records.find((r) => r.category === "Longest Run");
      expect(longest).toBeDefined();
      expect(longest?.distanceMeters).toBeGreaterThan(5000);
    }
  }, 20000);

  it("harus berhasil memanggil getSleepSummariesRange pada rentang 31 hari dan 32 hari tanpa ditolak server", async () => {
    const client = new GarminHttpClient({ isSandbox: false });

    // 1. Rentang 31 hari inklusif (30 September s.d. 30 Oktober 2026): membuktikan request tidak ditolak
    const res31 = await client.getSleepSummariesRange("2026-09-30", "2026-10-30");
    expect("error" in res31 && res31.error).toBeFalsy();

    // 2. Rentang 32 hari inklusif (29 September s.d. 30 Oktober 2026): membuktikan otomatis di-chunking dan tidak ditolak
    const res32 = await client.getSleepSummariesRange("2026-09-29", "2026-10-30");
    expect("error" in res32 && res32.error).toBeFalsy();

    if (!("error" in res32) && Array.isArray(res32.data)) {
      expect(res32.data.length).toBeGreaterThan(0);
    }
  }, 30000);

  it("harus berhasil memanggil getStepsRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getStepsRange("2026-10-25", "2026-10-27");
    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res)) {
      expect(Array.isArray(res.data)).toBe(true);
    }
  }, 20000);

  it("harus berhasil memanggil getHydrationRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getHydrationRange("2026-10-25", "2026-10-27");
    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res)) {
      expect(Array.isArray(res.data)).toBe(true);
    }
  }, 20000);

  it("harus berhasil memanggil getDailySummariesV2 pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getDailySummariesV2("2026-10-25", "2026-10-27");
    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res)) {
      expect(res.data).toBeDefined();
      expect(Array.isArray(res.data?.data)).toBe(true);
    }
  }, 20000);

  it("harus berhasil memanggil getWellnessActivitiesRange pada rentang pendek tanpa error", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.getWellnessActivitiesRange("2026-10-25", "2026-10-27");
    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res)) {
      expect(Array.isArray(res.data)).toBe(true);
    }
  }, 20000);

  it("harus memfilter searchActivities dengan minDistance >= 1000m (minDistanceKm=1)", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const res = await client.searchActivities({
      activityType: "running",
      minDistance: 1000,
      limit: 5,
    });
    expect("error" in res && res.error).toBeFalsy();
    if (!("error" in res) && Array.isArray(res.data)) {
      expect(res.data.length).toBeGreaterThan(0);
      for (const act of res.data) {
        expect(act.distance).toBeGreaterThanOrEqual(1000);
      }
    }
  }, 20000);

  it("harus mengambil aktivitas lari dengan requiredField=vO2MaxValue dan membandingkan VO2 Max dari FIT", async () => {
    const client = new GarminHttpClient({ isSandbox: false });
    const searchRes = await client.searchActivities({
      activityType: "running",
      requiredField: ["vO2MaxValue"],
      limit: 10,
    });
    expect("error" in searchRes && searchRes.error).toBeFalsy();

    if (!("error" in searchRes) && Array.isArray(searchRes.data)) {
      expect(searchRes.data.length).toBeGreaterThan(0);
      const candidates = searchRes.data.slice(0, 3);

      for (const act of candidates) {
        const fitRes = await client.downloadActivityFit(act.activityId);
        expect("error" in fitRes && fitRes.error).toBeFalsy();
        if (!("error" in fitRes) || !fitRes.error) {
          const parsed = FitTelemetryParser.parse(fitRes.data);
          expect(parsed.vo2MaxExact).toBeDefined();

          if (act.vO2MaxValue !== undefined && parsed.vo2MaxExact !== undefined) {
            const searchVal = Number(act.vO2MaxValue);
            const diff = Math.abs(parsed.vo2MaxExact - searchVal);
            const tolerance = 0.5; // toleransi pembulatan sesuai presisi nilai Garmin
            expect(
              diff <= tolerance,
              `Selisih VO2 Max (${diff.toFixed(2)}) melebihi toleransi ${tolerance}`,
            ).toBe(true);
          }
        }
      }
    }
  }, 30000);
});
