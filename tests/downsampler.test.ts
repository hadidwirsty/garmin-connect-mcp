import { describe, expect, it } from "vitest";

import { downsampleTelemetry } from "../src/fit/downsampler.js";

import type { TelemetryPoint } from "../src/types/biometrics.js";

describe("downsampleTelemetry (TDD)", () => {
  it("harus menangani array kosong secara aman", () => {
    const result = downsampleTelemetry([], "5s");
    expect(result.records).toEqual([]);
    expect(result.summary.totalPoints).toBe(0);
    expect(result.summary.durationSeconds).toBe(0);
  });

  it("harus mereduksi resolusi sesuai sampling 5s", () => {
    // Generate 60 detik data (60 points)
    const points: TelemetryPoint[] = Array.from({ length: 60 }, (_, i) => ({
      timestamp: 1700000000000 + i * 1000,
      timeOffsetSeconds: i,
      heartRate: 140 + (i % 10),
      cadence: 175 + (i % 5),
      power: 250 + (i % 20),
      speed: 3.33, // ~5:00 min/km
      distanceMeters: i * 3.33,
      altitude: 50 + i * 0.1,
    }));

    const result = downsampleTelemetry(points, "5s");

    // Dari 60 titik (0..59 detik) dengan interval 5s: 12 titik interval reguler + 1 titik akhir = 13 titik
    expect(result.records.length).toBe(13);
    expect(result.summary.samplingInterval).toBe("5s");
    expect(result.summary.totalPoints).toBe(13);
    expect(result.summary.durationSeconds).toBe(59);
    expect(result.summary.avgHeartRate).toBeGreaterThanOrEqual(140);
    expect(result.summary.avgCadence).toBeGreaterThanOrEqual(175);
    expect(result.summary.avgPower).toBeGreaterThanOrEqual(250);
    expect(result.summary.avgPace).toBe("05:00 /km");
  });

  it("harus mempertahankan semua data saat sampling 1s", () => {
    const points: TelemetryPoint[] = Array.from({ length: 10 }, (_, i) => ({
      timestamp: 1700000000000 + i * 1000,
      timeOffsetSeconds: i,
      heartRate: 150,
      power: 260,
    }));

    const result = downsampleTelemetry(points, "1s");
    expect(result.records.length).toBe(10);
    expect(result.summary.samplingInterval).toBe("1s");
  });

  it("harus memfilter sampel berbasis transisi kilometer saat sampling split", () => {
    const points: TelemetryPoint[] = [
      { timestamp: 1000, timeOffsetSeconds: 0, distanceMeters: 100, heartRate: 140 },
      { timestamp: 2000, timeOffsetSeconds: 300, distanceMeters: 1000, heartRate: 145 },
      { timestamp: 3000, timeOffsetSeconds: 600, distanceMeters: 2000, heartRate: 152 },
      { timestamp: 4000, timeOffsetSeconds: 900, distanceMeters: 2500, heartRate: 155 },
    ];

    const result = downsampleTelemetry(points, "split");
    // Titik awal, km 1, km 2, dan titik akhir
    expect(result.records.length).toBeGreaterThanOrEqual(3);
    expect(result.summary.samplingInterval).toBe("split");
  });
});
