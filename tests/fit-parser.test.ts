import { describe, expect, it } from "vitest";

import { FitTelemetryParser } from "../src/fit/parser.js";

describe("FitTelemetryParser (TDD)", () => {
  it("harus menolak buffer yang kurang dari ukuran minimum header FIT (12 bytes)", () => {
    const invalidBuffer = new Uint8Array([1, 2, 3]).buffer;
    expect(() => FitTelemetryParser.parse(invalidBuffer)).toThrow(
      "Ukuran buffer tidak valid untuk header file FIT",
    );
  });

  it("harus memvalidasi signature .FIT pada header", () => {
    // 14 bytes dengan signature salah "FAIL"
    const badSig = new Uint8Array([14, 0, 0, 0, 0, 0, 0, 0, 70, 65, 73, 76, 0, 0]).buffer;
    expect(() => FitTelemetryParser.parse(badSig)).toThrow("Signature header FIT tidak valid");
  });

  it("harus berhasil mem-parsing file FIT valid dengan signature .FIT", () => {
    // 14 bytes header standar FIT: [14, 0, 0, 0, 0, 0, 0, 0, '.', 'F', 'I', 'T', 0, 0]
    const validHeader = new Uint8Array([
      14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0,
    ]).buffer;

    const points = FitTelemetryParser.parse(validHeader);
    expect(Array.isArray(points)).toBe(true);
  });

  it("harus menangani payload FIT biner yang terpotong secara defensif", () => {
    // Header valid 14 bytes + dataSize 100 bytes tapi buffer hanya 20 bytes total (terpotong)
    const truncatedBuf = new Uint8Array(20);
    truncatedBuf.set([14, 32, 0, 0, 100, 0, 0, 0, 46, 70, 73, 84, 0, 0]);
    // Buat dummy record header definition
    truncatedBuf[14] = 0x40; // definition message
    truncatedBuf[15] = 0;

    expect(() => FitTelemetryParser.parse(truncatedBuf.buffer)).toThrow(
      "Berkas FIT terpotong atau korup",
    );
  });

  it("harus dapat menghasilkan telemetri sintetis realistis untuk simulasi aktivitas", () => {
    const points = FitTelemetryParser.generateSyntheticTelemetry({
      durationSeconds: 120,
      baseHeartRate: 150,
      baseCadence: 180,
      basePower: 260,
    });

    expect(points.length).toBe(120);
    expect(points[0].heartRate).toBeGreaterThanOrEqual(145);
    expect(points[0].cadence).toBeGreaterThanOrEqual(175);
    expect(points[0].power).toBeGreaterThanOrEqual(250);
    expect(points[119].timeOffsetSeconds).toBe(119);
  });
});
