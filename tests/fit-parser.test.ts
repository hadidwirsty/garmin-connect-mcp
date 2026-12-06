import zlib from "node:zlib";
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

  describe("Fase 3: Protokol FIT Lengkap, Sentinel Invalid & Keamanan ZIP", () => {
    function buildFitHeader(dataSize: number): Uint8Array {
      const header = new Uint8Array(14);
      const v = new DataView(header.buffer);
      v.setUint8(0, 14);
      v.setUint8(1, 32);
      v.setUint16(2, 2100, true);
      v.setUint32(4, dataSize, true);
      header.set([46, 70, 73, 84], 8); // ".FIT"
      return header;
    }

    function wrapFitFile(payload: Uint8Array, includeTrailingCrc = true): ArrayBuffer {
      const header = buildFitHeader(payload.length);
      const total = header.length + payload.length + (includeTrailingCrc ? 2 : 0);
      const out = new Uint8Array(total);
      out.set(header, 0);
      out.set(payload, header.length);
      return out.buffer;
    }

    function buildSingleZipEntry(
      filename: string,
      content: Uint8Array,
      method: 0 | 8,
    ): ArrayBuffer {
      const nameBytes = new TextEncoder().encode(filename);
      const body = method === 8 ? zlib.deflateRawSync(content) : content;
      const out = new Uint8Array(30 + nameBytes.length + body.length);
      const v = new DataView(out.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(8, method, true);
      v.setUint32(18, body.length, true);
      v.setUint32(22, content.length, true);
      v.setUint16(26, nameBytes.length, true);
      v.setUint16(28, 0, true);
      out.set(nameBytes, 30);
      out.set(body, 30 + nameBytes.length);
      return out.buffer;
    }

    it("harus mengekstrak seluruh field Record #20 termasuk tanpa trailing CRC 2 byte", () => {
      // Definition local 0 -> global 20, fields: 253(4), 3(1), 4(1), 7(2), 6(2), 5(4), 2(2), 0(4), 1(4)
      const def = [
        0x40, 0, 0, 20, 0, 9,
        253, 4, 134,
        3, 1, 2,
        4, 1, 2,
        7, 2, 132,
        6, 2, 132,
        5, 4, 134,
        2, 2, 132,
        0, 4, 133,
        1, 4, 133,
      ];
      const dataBuf = new Uint8Array(1 + 24);
      const dv = new DataView(dataBuf.buffer);
      dv.setUint8(0, 0x00);
      dv.setUint32(1, 1000, true); // timestamp
      dv.setUint8(5, 154); // HR
      dv.setUint8(6, 90); // cadence -> *2 = 180
      dv.setUint16(7, 285, true); // power
      dv.setUint16(9, 3500, true); // speed -> 3.5 m/s
      dv.setUint32(11, 123450, true); // distance -> 1234.5 m
      dv.setUint16(15, 2750, true); // altitude -> 2750/5 - 500 = 50 m
      dv.setInt32(17, -74099370, true); // lat
      dv.setInt32(21, 1271474600, true); // lon

      const payload = new Uint8Array([...def, ...dataBuf]);
      const fitBuf = wrapFitFile(payload, false); // TANPA 2-byte CRC penutup!

      const res = FitTelemetryParser.parse(fitBuf);
      expect(res.records).toHaveLength(1);
      expect(res.records[0].heartRate).toBe(154);
      expect(res.records[0].cadence).toBe(180);
      expect(res.records[0].power).toBe(285);
      expect(res.records[0].speed).toBe(3.5);
      expect(res.records[0].distanceMeters).toBe(1234.5);
      expect(res.records[0].altitude).toBe(50);
      expect(res.records[0].longitude).toBeCloseTo(1271474600 * (180 / 2147483648), 5);
    });

    it("harus menangani Compressed Timestamp Header, Developer Data Fields, dan Big-Endian tanpa desinkronisasi", () => {
      // Def 0 (Big-Endian, hasDevData=1): global 20, fields: 253(4), 3(1) + 1 dev field (size 4 bytes)
      const def0 = [
        0x60, 0, 1, 0, 20, 2, // 0x40 | 0x20 = 0x60, arch=1 (big endian), global=20
        253, 4, 134,
        3, 1, 2,
        1, // numDevFields = 1
        0, 4, 0, // devFieldNum=0, size=4, devIdx=0
      ];

      // Data 0: local 0, timestamp=1000 (BE), HR=150, + 4 byte dev data
      const data0 = new Uint8Array(1 + 5 + 4);
      const dv0 = new DataView(data0.buffer);
      dv0.setUint8(0, 0x00);
      dv0.setUint32(1, 1000, false); // Big-Endian
      dv0.setUint8(5, 150);
      dv0.setUint32(6, 0xdeadbeef, false);

      // Def 1 (Big-Endian): global 20, field: 3(1) only (untuk compressed timestamp header)
      const def1 = [
        0x41, 0, 1, 0, 20, 1, // local 1, arch=1 (BE), global=20
        3, 1, 2,
      ];

      // Compressed Timestamp Header: bit7=1, local=1 (0x20), offset=(1000 & 0x1f)+5 = 8+5 = 13 (0x0d) -> 0x80 | 0x20 | 13 = 0xad
      const data1 = [0xad, 158]; // HR=158

      const payload = new Uint8Array([...def0, ...data0, ...def1, ...data1]);
      const res = FitTelemetryParser.parse(wrapFitFile(payload));
      expect(res.records).toHaveLength(2);
      expect(res.records[0].heartRate).toBe(150);
      expect(res.records[1].heartRate).toBe(158);
      expect(res.records[1].timeOffsetSeconds).toBe(5);
    });

    it("harus memfilter nilai sentinel invalid FIT (0xFF, 0xFFFF, 0xFFFFFFFF, 0x7FFFFFFF)", () => {
      const def = [
        0x40, 0, 0, 20, 0, 7,
        253, 4, 134,
        3, 1, 2,
        4, 1, 2,
        7, 2, 132,
        6, 2, 132,
        5, 4, 134,
        0, 4, 133,
      ];
      const data = new Uint8Array(1 + 18);
      const dv = new DataView(data.buffer);
      dv.setUint8(0, 0x00);
      dv.setUint32(1, 1000, true);
      dv.setUint8(5, 0xff); // invalid HR
      dv.setUint8(6, 0xff); // invalid cadence
      dv.setUint16(7, 0xffff, true); // invalid power
      dv.setUint16(9, 0xffff, true); // invalid speed
      dv.setUint32(11, 0xffffffff, true); // invalid distance
      dv.setInt32(15, 0x7fffffff, true); // invalid lat

      const res = FitTelemetryParser.parse(wrapFitFile(new Uint8Array([...def, ...data])));
      expect(res.records).toHaveLength(1);
      expect(res.records[0].heartRate).toBeUndefined();
      expect(res.records[0].cadence).toBeUndefined();
      expect(res.records[0].power).toBeUndefined();
      expect(res.records[0].speed).toBeUndefined();
      expect(res.records[0].distanceMeters).toBeUndefined();
      expect(res.records[0].latitude).toBeUndefined();
    });

    it("harus mendukung ZIP metode STORE (0) dan DEFLATE (8) serta menolak ZIP bomb > 50 MB", () => {
      const validFit = new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]);

      const zipStore = buildSingleZipEntry("activity.fit", validFit, 0);
      expect(FitTelemetryParser.parse(zipStore).records).toEqual([]);

      const zipDeflate = buildSingleZipEntry("activity.fit", validFit, 8);
      expect(FitTelemetryParser.parse(zipDeflate).records).toEqual([]);

      // ZIP bomb header claiming 60 MB uncompressed size
      const bombZip = new Uint8Array(buildSingleZipEntry("bomb.fit", validFit, 8));
      const bv = new DataView(bombZip.buffer);
      bv.setUint32(22, 60 * 1024 * 1024, true);
      expect(() => FitTelemetryParser.parse(bombZip.buffer)).toThrow(/50 MB|batas/i);
    });
  });
});
