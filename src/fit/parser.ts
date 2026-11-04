/**
 * Parser file biner .FIT (Flexible and Interoperable Data Transfer) untuk Garmin Running.
 * Mengekstrak rekaman telemetri per-detik (detak jantung, cadence, Garmin Running Power, GPS, elevasi)
 * dan metrik biometrik tingkat lanjut seperti sub-integer VO2 Max (pesan global 140).
 */

import { Buffer } from "node:buffer";
import zlib from "node:zlib";

import type { TelemetryPoint } from "../types/biometrics.js";

export interface SyntheticTelemetryOptions {
  durationSeconds?: number;
  baseHeartRate?: number;
  baseCadence?: number;
  basePower?: number;
  baseSpeedMps?: number;
  baseAltitude?: number;
  startEpochMs?: number;
  vo2MaxExact?: number;
  vo2MaxDisplay?: number;
}

export interface ParsedFitResult {
  records: TelemetryPoint[];
  vo2MaxExact?: number;
  vo2MaxDisplay?: number;
}

export class FitTelemetryParser {
  /**
   * Mengekstrak buffer mentah dari file ZIP jika payload dikompresi Garmin download-service.
   */
  private static extractFitFromZip(buffer: ArrayBuffer): ArrayBuffer {
    const view = new DataView(buffer);
    if (buffer.byteLength >= 30 && view.getUint32(0, true) === 0x04034b50) {
      const fnLen = view.getUint16(26, true);
      const extraLen = view.getUint16(28, true);
      const dataStart = 30 + fnLen + extraLen;
      if (dataStart > buffer.byteLength) {
        throw new Error("Gagal mendekompresi arsip ZIP file FIT: header file ZIP terpotong atau korup.");
      }
      try {
        const rawSlice = Buffer.from(buffer, dataStart);
        const decompressed = zlib.inflateRawSync(rawSlice);
        return decompressed.buffer.slice(
          decompressed.byteOffset,
          decompressed.byteOffset + decompressed.byteLength,
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Gagal mendekompresi arsip ZIP file FIT: ${msg}`);
      }
    }
    return buffer;
  }

  /**
   * Memvalidasi dan mengekstrak TelemetryPoint serta VO2 Max dari ArrayBuffer file .FIT (atau arsip ZIP Garmin)
   */
  public static parse(rawBuffer: ArrayBuffer): ParsedFitResult {
    if (!rawBuffer || rawBuffer.byteLength < 12) {
      throw new Error("Ukuran buffer tidak valid untuk header file FIT (minimal 12 bytes).");
    }

    const buffer = this.extractFitFromZip(rawBuffer);
    const view = new DataView(buffer);
    const headerSize = view.getUint8(0);
    if (headerSize < 12 || headerSize > buffer.byteLength) {
      throw new Error(`Ukuran header FIT tidak valid: ${headerSize}`);
    }

    // Periksa signature ".FIT" pada byte 8 s.d. 11
    const tag = String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11),
    );

    if (tag !== ".FIT") {
      throw new Error(`Signature header FIT tidak valid: ${tag}`);
    }

    const dataSize = view.getUint32(4, true);
    const records: TelemetryPoint[] = [];
    let vo2MaxExact: number | undefined = undefined;
    let vo2MaxDisplay: number | undefined = undefined;

    // Jika buffer hanya berisi header (misal header minimal 14 bytes)
    if (buffer.byteLength <= headerSize || dataSize === 0) {
      return { records };
    }

    if (buffer.byteLength < headerSize + dataSize) {
      throw new Error(
        `Berkas FIT terpotong atau korup: dataSize (${dataSize}) melebihi ukuran buffer (${buffer.byteLength - headerSize})`,
      );
    }

    // Parsing struktur dasar pesan FIT
    let offset = headerSize;
    const endOffset = Math.min(buffer.byteLength - 2, headerSize + dataSize); // 2 byte terakhir adalah CRC file

    // Definisi field untuk masing-masing local message type (0-15)
    interface FieldDef {
      fieldNum: number;
      size: number;
      baseType: number;
    }

    interface MessageDef {
      globalMsgNum: number;
      fields: FieldDef[];
    }

    const definitions = new Map<number, MessageDef>();
    let firstTimestamp: number | undefined = undefined;

    try {
      while (offset < endOffset) {
        if (offset >= view.byteLength) break;
        const recordHeader = view.getUint8(offset++);

        // Periksa apakah ini header bertekanan timestamp (compressed timestamp header)
        const isCompressed = (recordHeader & 0x80) !== 0;

        if (isCompressed) {
          // Lewati compressed header jika terjadi
          continue;
        }

        const isDefinition = (recordHeader & 0x40) !== 0;
        const hasDevData = (recordHeader & 0x20) !== 0;
        const localMsgType = recordHeader & 0x0f;

        if (isDefinition) {
          if (offset + 5 > endOffset) break;
          offset++; // reserved byte
          const architecture = view.getUint8(offset++); // 0 = Little Endian, 1 = Big Endian
          const isLittleEndian = architecture === 0;
          const globalMsgNum = isLittleEndian
            ? view.getUint16(offset, true)
            : view.getUint16(offset, false);
          offset += 2;

          const numFields = view.getUint8(offset++);
          const fields: FieldDef[] = [];

          for (let i = 0; i < numFields; i++) {
            if (offset + 3 > endOffset) break;
            const fieldNum = view.getUint8(offset++);
            const size = view.getUint8(offset++);
            const baseType = view.getUint8(offset++);
            fields.push({ fieldNum, size, baseType });
          }

          if (hasDevData) {
            const numDevFields = view.getUint8(offset++);
            offset += numDevFields * 3;
          }

          definitions.set(localMsgType, { globalMsgNum, fields });
        } else {
          // Data Message
          const def = definitions.get(localMsgType);
          if (!def) {
            // Tidak ada definisi untuk tipe lokal ini, berhenti untuk menghindari desinkronisasi offset
            break;
          }

          // Global message 20 adalah "record" (telemetri per detik)
          if (def.globalMsgNum === 20) {
            let timestampSec: number | undefined = undefined;
            let heartRate: number | undefined = undefined;
            let cadence: number | undefined = undefined;
            let power: number | undefined = undefined;
            let speed: number | undefined = undefined;
            let distance: number | undefined = undefined;
            let altitude: number | undefined = undefined;
            let lat: number | undefined = undefined;
            let lon: number | undefined = undefined;

            for (const field of def.fields) {
              if (offset + field.size > endOffset) break;

              if (field.fieldNum === 253 && field.size === 4) {
                // Garmin Epoch: Dec 31 1989 00:00:00 UTC (631065600 epoch detik)
                const garminSec = view.getUint32(offset, true);
                timestampSec = (garminSec + 631065600) * 1000;
              } else if (field.fieldNum === 3 && field.size === 1) {
                heartRate = view.getUint8(offset);
              } else if (field.fieldNum === 4 && field.size === 1) {
                const rawCadence = view.getUint8(offset);
                // Beberapa model jam tangan lari Garmin mencatat rpm per kaki, kalikan 2 untuk SPM lari
                cadence = rawCadence > 0 && rawCadence < 120 ? rawCadence * 2 : rawCadence;
              } else if (field.fieldNum === 7 && field.size === 2) {
                power = view.getUint16(offset, true);
              } else if (field.fieldNum === 6 && field.size === 2) {
                speed = view.getUint16(offset, true) / 1000; // m/s
              } else if (field.fieldNum === 73 && field.size === 4) {
                speed = view.getUint32(offset, true) / 1000; // enhanced_speed m/s
              } else if (field.fieldNum === 5 && field.size === 4) {
                distance = view.getUint32(offset, true) / 100; // meters
              } else if (field.fieldNum === 2 && field.size === 2) {
                altitude = view.getUint16(offset, true) / 5 - 500; // meters
              } else if (field.fieldNum === 78 && field.size === 4) {
                altitude = view.getUint32(offset, true) / 5 - 500; // enhanced_altitude meters
              } else if (field.fieldNum === 0 && field.size === 4) {
                lat = view.getInt32(offset, true) * (180 / 2147483648);
              } else if (field.fieldNum === 1 && field.size === 4) {
                lon = view.getInt32(offset, true) * (180 / 2147483648);
              }

              offset += field.size;
            }

            if (timestampSec !== undefined) {
              if (firstTimestamp === undefined) firstTimestamp = timestampSec;
              records.push({
                timestamp: timestampSec,
                timeOffsetSeconds: Math.round((timestampSec - firstTimestamp) / 1000),
                heartRate,
                cadence,
                power,
                speed,
                distanceMeters: distance,
                altitude,
                latitude: lat,
                longitude: lon,
              });
            }
          } else if (def.globalMsgNum === 140) {
            // Pesan global 140 (Sub-Integer VO2 Max)
            // Field 7 = "vo2_max" (uint16 / uint32, berskala 65536, dikalikan 3.5 METs).
            // ASAL-USUL: Pesan 140 tidak terdokumentasi di SDK publik; rumus skala ((raw * 3.5) / 65536)
            // berasal dari pengetahuan komunitas yang tidak ditautkan ke sumber spesifik; tidak diverifikasi.
            for (const field of def.fields) {
              if (offset + field.size > endOffset) break;

              if (field.fieldNum === 7) {
                let rawVo2: number | undefined = undefined;
                if (field.size === 2) {
                  rawVo2 = view.getUint16(offset, true);
                } else if (field.size === 4) {
                  rawVo2 = view.getUint32(offset, true);
                }

                if (rawVo2 !== undefined && rawVo2 > 0) {
                  const calculatedVo2 = (rawVo2 * 3.5) / 65536.0;
                  if (calculatedVo2 >= 15 && calculatedVo2 <= 95) {
                    vo2MaxExact = Math.round(calculatedVo2 * 100) / 100;
                    vo2MaxDisplay = Math.round(calculatedVo2);
                  }
                }
              }

              offset += field.size;
            }
          } else {
            // Lewati ukuran data message lainnya
            for (const field of def.fields) {
              offset += field.size;
            }
          }
        }
      }
    } catch (err: unknown) {
      // Jika terjadi kesalahan pembacaan di luar batas (truncated buffer)
      if (records.length === 0) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Berkas FIT terpotong atau korup saat parsing rekaman biner: ${message}`);
      }
      // Jika sebagian records sudah berhasil diekstrak, kembalikan data parsial yang valid
    }

    return {
      records,
      vo2MaxExact,
      vo2MaxDisplay,
    };
  }

  /**
   * Menghasilkan telemetri sintetis realistis untuk simulasi aktivitas (misal pengujian sandbox).
   */
  public static generateSyntheticTelemetry(options: SyntheticTelemetryOptions = {}): TelemetryPoint[] {
    const duration = options.durationSeconds ?? 300;
    const baseHr = options.baseHeartRate ?? 152;
    const baseCadence = options.baseCadence ?? 178;
    const basePower = options.basePower ?? 265;
    const baseSpeed = options.baseSpeedMps ?? 3.33;
    const baseAlt = options.baseAltitude ?? 45;
    const startMs = options.startEpochMs ?? Date.now() - duration * 1000;

    const points: TelemetryPoint[] = [];

    for (let i = 0; i < duration; i++) {
      // Tambahkan variasi fisiologis halus
      const hrFluctuation = Math.sin(i / 30) * 3 + (i % 7 === 0 ? 1 : 0);
      const cadenceFluctuation = Math.cos(i / 20) * 2;
      const powerFluctuation = Math.sin(i / 15) * 12;

      points.push({
        timestamp: startMs + i * 1000,
        timeOffsetSeconds: i,
        heartRate: Math.round(baseHr + hrFluctuation),
        cadence: Math.round(baseCadence + cadenceFluctuation),
        power: Math.round(basePower + powerFluctuation),
        speed: Math.round((baseSpeed + Math.sin(i / 50) * 0.15) * 100) / 100,
        distanceMeters: Math.round(i * baseSpeed * 10) / 10,
        altitude: Math.round((baseAlt + i * 0.05) * 10) / 10,
        latitude: -6.2088 + i * 0.00001,
        longitude: 106.8456 + i * 0.00001,
      });
    }

    return points;
  }
}
