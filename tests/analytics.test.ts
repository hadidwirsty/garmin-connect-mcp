import { describe, expect, it } from "vitest";

import {
  calculateAerobicDecoupling,
  compareActivities,
  extractActivitySplits,
  findPersonalRecords,
  formatDuration,
  formatPaceFromSpeed,
} from "../src/fit/analytics.js";

describe("Fit Analytics & Running Science (TDD)", () => {
  describe("extractActivitySplits", () => {
    it("harus mengekstrak splits dari splitSummaries, splits, atau lapDTOs", () => {
      const mockActivity = {
        splitSummaries: [
          { distance: 1000, duration: 320, averageHR: 144, averageSpeed: 3.125 },
          { distance: 1000, duration: 310, averageHR: 148, averageSpeed: 3.225 },
        ],
      };

      const splits = extractActivitySplits(mockActivity);
      expect(splits.length).toBe(2);
      expect(splits[0].distanceMeters).toBe(1000);
      expect(splits[0].durationSeconds).toBe(320);
      expect(splits[0].averageHeartRate).toBe(144);
      expect(splits[0].averageSpeed).toBe(3.125);
    });

    it("harus menangani data non-objek secara aman dan mengembalikan array kosong", () => {
      expect(extractActivitySplits(null)).toEqual([]);
      expect(extractActivitySplits(undefined)).toEqual([]);
      expect(extractActivitySplits("invalid")).toEqual([]);
    });
  });
  describe("formatDuration & formatPaceFromSpeed", () => {
    it("harus memformat detik ke format HH:MM:SS atau MM:SS dengan benar", () => {
      expect(formatDuration(65)).toBe("01:05");
      expect(formatDuration(3665)).toBe("01:01:05");
    });

    it("harus memformat speed (m/s) ke format pace MM:SS /km", () => {
      // 3.333 m/s = 300 s/km = 05:00 /km
      expect(formatPaceFromSpeed(3.3333)).toBe("05:00 /km");
      expect(formatPaceFromSpeed(0)).toBe("-");
    });
  });

  describe("calculateAerobicDecoupling", () => {
    it("harus menghitung cardiac drift / aerobic decoupling secara akurat", () => {
      // Split 1-4 vs Split 5-8
      const splits = [
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 }, // EF1 = (1000/300) / 140 = 3.333 / 140 = 0.02381
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 140 },
        // Second half: HR naik ke 148 pada pace yang sama (drift)
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
        { distanceMeters: 1000, durationSeconds: 300, averageHeartRate: 148 },
      ];

      const result = calculateAerobicDecoupling(splits);
      expect(result.decouplingPct).toBeDefined();
      // Drift sekitar (148 - 140) / 148 * 100 = ~5.4%
      expect(result.decouplingPct).toBeGreaterThan(5.0);
      expect(result.decouplingPct).toBeLessThan(6.0);
      expect(result.assessment).toContain("Drift");
    });

    it("harus mengembalikan undefined jika jumlah split tidak mencukupi (<2)", () => {
      const result = calculateAerobicDecoupling([{ distanceMeters: 1000, durationSeconds: 300 }]);
      expect(result.decouplingPct).toBeUndefined();
    });
  });

  describe("compareActivities", () => {
    it("harus membandingkan dua aktivitas lari head-to-head dengan delta dan verdict yang jelas", () => {
      const actA = {
        activityId: 101,
        activityName: "Morning Easy Run",
        startTimeLocal: "2026-03-01 06:00:00",
        distance: 5000,
        duration: 1800, // 30:00, 6:00/km
        averageSpeed: 2.777,
        averageHR: 145,
        averageRunningCadenceInStepsPerMinute: 172,
        elevationGain: 20,
      };

      const actB = {
        activityId: 102,
        activityName: "Morning Progressive Run",
        startTimeLocal: "2026-03-08 06:00:00",
        distance: 5000,
        duration: 1650, // 27:30, 5:30/km
        averageSpeed: 3.03,
        averageHR: 142,
        averageRunningCadenceInStepsPerMinute: 176,
        elevationGain: 22,
      };

      const comparison = compareActivities(actA, actB);
      expect(comparison.activityA.id).toBe(101);
      expect(comparison.activityB.id).toBe(102);
      expect(comparison.comparisons.length).toBeGreaterThan(3);

      // Verifikasi metrik pace dan heart rate
      const paceMetric = comparison.comparisons.find((m) => m.metricName.includes("Pace"));
      expect(paceMetric).toBeDefined();

      const hrMetric = comparison.comparisons.find((m) => m.metricName.includes("Heart Rate"));
      expect(hrMetric).toBeDefined();
      expect(hrMetric?.verdict).toContain("B Lebih Rendah");

      expect(comparison.overallVerdict).toBeDefined();
    });
  });

  describe("findPersonalRecords", () => {
    it("harus mengekstrak rekor terbaik untuk kategori 5K, 10K, dan Longest Run", () => {
      const mockActivities = [
        {
          activityId: 1,
          activityName: "5K Solo TT",
          startTimeLocal: "2026-02-15",
          distance: 5050,
          duration: 1320, // 22:00
          averageHR: 168,
        },
        {
          activityId: 2,
          activityName: "5K Recovery",
          startTimeLocal: "2026-02-20",
          distance: 5020,
          duration: 1800, // 30:00
          averageHR: 135,
        },
        {
          activityId: 3,
          activityName: "Sunday Long Run",
          startTimeLocal: "2026-02-22",
          distance: 15400, // 15.4 km
          duration: 5400,
          averageHR: 146,
        },
      ];

      const records = findPersonalRecords(mockActivities);
      const pr5k = records.find((r) => r.category === "5K");
      expect(pr5k).toBeDefined();
      expect(pr5k?.activityId).toBe(1);
      expect(pr5k?.durationSeconds).toBe(1320);

      const longest = records.find((r) => r.category === "Longest Run");
      expect(longest).toBeDefined();
      expect(longest?.activityId).toBe(3);
      expect(longest?.distanceMeters).toBe(15400);
    });
  });
});
