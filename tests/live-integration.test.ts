import { describe, expect, it } from "vitest";

import { GarminHttpClient } from "../src/client/garmin-client.js";
import { findPersonalRecords } from "../src/fit/analytics.js";
import { FitTelemetryParser } from "../src/fit/parser.js";

describe("Live Running Science Integration", () => {
  const hasKey = !!process.env.GARMIN_PERSONAL_API_KEY && process.env.GARMIN_SANDBOX !== "true";

  it.runIf(hasKey)("harus mengekstrak Sub-Integer VO2 Max dari aktivitas lari riil Garmin (#24840941296)", async () => {
    const client = new GarminHttpClient();
    const fitRes = await client.downloadActivityFit(24840941296);

    expect("error" in fitRes && fitRes.error).toBeFalsy();
    if (!("error" in fitRes) || !fitRes.error) {
      const parsed = FitTelemetryParser.parse(fitRes.data);
      expect(parsed.records.length).toBeGreaterThan(100);
      expect(parsed.vo2MaxExact).toBeDefined();
      expect(parsed.vo2MaxExact).toBe(37.65);
      expect(parsed.vo2MaxDisplay).toBe(38);
    }
  }, 20000);

  it.runIf(hasKey)("harus mengekstrak Personal Records dari riwayat lari riil Garmin", async () => {
    const client = new GarminHttpClient();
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
});
