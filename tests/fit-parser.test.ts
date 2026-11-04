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

    const res = FitTelemetryParser.parse(validHeader);
    expect(Array.isArray(res.records)).toBe(true);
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

  it("harus berhasil mengekstrak Sub-Integer VO2 Max dari FIT message 140", () => {
    // Bangun buffer FIT minimal dengan 1 definition message 140 dan 1 data message
    // Header 14 bytes
    // Data size = 1 (header def) + 5 + 3 (field 7) + 1 (header data) + 4 (uint32) = 14 bytes
    const buf = new Uint8Array(14 + 14 + 2); // 30 bytes total
    // FIT Header
    buf.set([14, 32, 0, 0, 14, 0, 0, 0, 46, 70, 73, 84, 0, 0]);

    // Offset 14: Definition Message (header = 0x40 | localMsgType 0)
    buf[14] = 0x40; // Def message, local 0
    buf[15] = 0; // reserved
    buf[16] = 0; // architecture (little endian)
    // Global Msg Num: 140 (0x008C)
    buf[17] = 140;
    buf[18] = 0;
    buf[19] = 1; // 1 field
    // Field 0: fieldNum=7, size=4, baseType=134 (uint32)
    buf[20] = 7;
    buf[21] = 4;
    buf[22] = 134;

    // Offset 23: Data Message (header = 0x00, local 0)
    buf[23] = 0x00;
    // Nilai raw VO2 Max: 705062 (0x000AC226 in Little Endian: 26, C2, 0A, 00)
    // (705062 * 3.5) / 65536 = 37.6534...
    buf[24] = 0x26;
    buf[25] = 0xc2;
    buf[26] = 0x0a;
    buf[27] = 0x00;

    const parsed = FitTelemetryParser.parse(buf.buffer);
    expect(parsed.vo2MaxExact).toBe(37.65);
    expect(parsed.vo2MaxDisplay).toBe(38);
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

  describe("extractFitFromZip Error Resilience", () => {
    it("harus melempar error deskriptif jika header file ZIP terpotong", () => {
      // 32 bytes buffer dengan ZIP local header signature 0x04034b50 (PK\x03\x04)
      const zipHeader = new Uint8Array(32);
      const view = new DataView(zipHeader.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(26, 100, true); // fnLen = 100 -> dataStart = 130 > 32

      expect(() => FitTelemetryParser.parse(zipHeader.buffer)).toThrow(
        "Gagal mendekompresi arsip ZIP file FIT: header file ZIP terpotong atau korup",
      );
    });

    it("harus melempar error deskriptif jika data payload deflate pada arsip ZIP korup", () => {
      // Header ZIP lokal valid 30 bytes + 0 fnLen + 0 extraLen + 10 bytes sampah (bukan deflate valid)
      const zipBuffer = new Uint8Array(40);
      const view = new DataView(zipBuffer.buffer);
      view.setUint32(0, 0x04034b50, true);
      view.setUint16(26, 0, true);
      view.setUint16(28, 0, true);
      zipBuffer.fill(0xff, 30); // bytes sampah

      expect(() => FitTelemetryParser.parse(zipBuffer.buffer)).toThrow(
        "Gagal mendekompresi arsip ZIP file FIT:",
      );
    });
  });
});
