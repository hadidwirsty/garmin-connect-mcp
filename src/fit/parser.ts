/**
 * Parser file biner .FIT (Flexible and Interoperable Data Transfer) untuk Garmin Running.
 * Mengekstrak rekaman telemetri per-detik (detak jantung, cadence, Garmin Running Power, GPS, elevasi)
 * dan metrik biometrik tingkat lanjut seperti sub-integer VO2 Max (pesan global 140).
 */

import { Buffer } from "node:buffer";
import zlib from "node:zlib";

import type { TelemetryPoint } from "../types/biometrics.js";

export const MAX_FIT_DECOMPRESSED_BYTES = 50 * 1024 * 1024;
const GARMIN_EPOCH_OFFSET_SEC = 631065600;
const INVALID_UINT8 = 0xff;
const INVALID_UINT16 = 0xffff;
const INVALID_UINT32 = 0xffffffff;
const INVALID_SINT32 = 0x7fffffff;

interface ZipEntry {
  filename: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  dataStart: number;
}

interface FieldDef {
  fieldNum: number;
  size: number;
  baseType: number;
}

interface MessageDef {
  globalMsgNum: number;
  isLittleEndian: boolean;
  fields: FieldDef[];
  devDataByteSize: number;
}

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
    if (buffer.byteLength < 30 || view.getUint32(0, true) !== 0x04034b50) {
      return buffer;
    }

    const decoder = new TextDecoder("utf-8");
    const entries: ZipEntry[] = [];
    let zipOffset = 0;

    while (
      zipOffset + 30 <= buffer.byteLength &&
      view.getUint32(zipOffset, true) === 0x04034b50
    ) {
      const compressionMethod = view.getUint16(zipOffset + 8, true);
      const compressedSize = view.getUint32(zipOffset + 18, true);
      const uncompressedSize = view.getUint32(zipOffset + 22, true);
      const fnLen = view.getUint16(zipOffset + 26, true);
      const extraLen = view.getUint16(zipOffset + 28, true);
      const dataStart = zipOffset + 30 + fnLen + extraLen;

      if (dataStart > buffer.byteLength) {
        throw new Error(
          "Gagal mendekompresi arsip ZIP file FIT: header file ZIP terpotong atau korup.",
        );
      }

      const filename = decoder.decode(new Uint8Array(buffer, zipOffset + 30, fnLen));
      entries.push({
        filename,
        compressionMethod,
        compressedSize,
        uncompressedSize,
        dataStart,
      });

      if (compressedSize === 0) {
        break;
      }
      zipOffset = dataStart + compressedSize;
    }

    const selected =
      entries.find((e) => e.filename.toLowerCase().endsWith(".fit")) ?? entries[0];
    if (!selected) {
      throw new Error("Gagal mendekompresi arsip ZIP file FIT: entri ZIP tidak ditemukan.");
    }

    if (selected.uncompressedSize > MAX_FIT_DECOMPRESSED_BYTES) {
      throw new Error(
        `Gagal mendekompresi arsip ZIP file FIT: ukuran dekompresi (${selected.uncompressedSize} byte) melebihi batas ${MAX_FIT_DECOMPRESSED_BYTES} byte (50 MB).`,
      );
    }

    const remainingBytes = buffer.byteLength - selected.dataStart;
    const payloadLen =
      selected.compressedSize > 0
        ? Math.min(selected.compressedSize, remainingBytes)
        : remainingBytes;

    if (selected.compressionMethod === 0) {
      if (selected.compressedSize === 0 && remainingBytes > 0) {
        throw new Error(
          "Gagal mendekompresi arsip ZIP file FIT: entri STORE memiliki ukuran 0 pada payload tidak kosong.",
        );
      }
      if (payloadLen > MAX_FIT_DECOMPRESSED_BYTES) {
        throw new Error(
          `Gagal mendekompresi arsip ZIP file FIT: ukuran payload melebihi batas 50 MB.`,
        );
      }
      return buffer.slice(selected.dataStart, selected.dataStart + payloadLen);
    }

    if (selected.compressionMethod === 8) {
      try {
        const rawSlice = Buffer.from(buffer, selected.dataStart, payloadLen);
        const decompressed = zlib.inflateRawSync(rawSlice, {
          maxOutputLength: MAX_FIT_DECOMPRESSED_BYTES,
        });
        return decompressed.buffer.slice(
          decompressed.byteOffset,
          decompressed.byteOffset + decompressed.byteLength,
        );
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`Gagal mendekompresi arsip ZIP file FIT: ${msg}`);
      }
    }

    throw new Error(
      `Gagal mendekompresi arsip ZIP file FIT: metode kompresi ZIP tidak didukung (${selected.compressionMethod}).`,
    );
  }

  /**
   * Memvalidasi dan mengekstrak TelemetryPoint serta VO2 Max dari ArrayBuffer file .FIT (atau arsip ZIP Garmin)
   */
  public static parse(rawBuffer: ArrayBuffer): ParsedFitResult {
    if (!rawBuffer || rawBuffer.byteLength < 12) {
      throw new Error("Ukuran buffer tidak valid untuk header file FIT (minimal 12 bytes).");
    }

    const buffer = this.extractFitFromZip(rawBuffer);
    if (buffer.byteLength < 12) {
      throw new Error("Ukuran buffer tidak valid untuk header file FIT (minimal 12 bytes).");
    }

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

    let offset = headerSize;
    const endOffset = headerSize + dataSize;
    const definitions = new Map<number, MessageDef>();
    let firstTimestampMs: number | undefined = undefined;
    let lastGarminSec: number | undefined = undefined;

    try {
      while (offset < endOffset) {
        if (offset >= view.byteLength) break;
        const recordHeader = view.getUint8(offset++);
        const isCompressed = (recordHeader & 0x80) !== 0;

        if (!isCompressed && (recordHeader & 0x40) !== 0) {
          // Definition Message
          if (offset + 5 > endOffset) break;
          const hasDevData = (recordHeader & 0x20) !== 0;
          const localMsgType = recordHeader & 0x0f;

          offset++; // reserved byte
          const architecture = view.getUint8(offset++); // 0 = Little Endian, 1 = Big Endian
          const isLittleEndian = architecture === 0;
          const globalMsgNum = view.getUint16(offset, isLittleEndian);
          offset += 2;

          const numFields = view.getUint8(offset++);
          const fields: FieldDef[] = [];
          let truncatedDefinition = false;

          for (let i = 0; i < numFields; i++) {
            if (offset + 3 > endOffset) {
              offset = endOffset;
              truncatedDefinition = true;
              break;
            }
            const fieldNum = view.getUint8(offset++);
            const size = view.getUint8(offset++);
            const baseType = view.getUint8(offset++);
            fields.push({ fieldNum, size, baseType });
          }

          if (truncatedDefinition) {
            continue;
          }

          let devDataByteSize = 0;
          if (hasDevData && offset < endOffset) {
            const numDevFields = view.getUint8(offset++);
            for (let i = 0; i < numDevFields; i++) {
              if (offset + 3 > endOffset) {
                offset = endOffset;
                truncatedDefinition = true;
                break;
              }
              offset++; // fieldNum
              const devSize = view.getUint8(offset++);
              offset++; // developerDataIndex
              devDataByteSize += devSize;
            }
          }

          if (truncatedDefinition) {
            continue;
          }

          definitions.set(localMsgType, {
            globalMsgNum,
            isLittleEndian,
            fields,
            devDataByteSize,
          });
          continue;
        }

        // Data Message (Normal atau Compressed Timestamp Header)
        const localMsgType = isCompressed
          ? (recordHeader >> 5) & 0x03
          : recordHeader & 0x0f;
        const def = definitions.get(localMsgType);
        if (!def) {
          break;
        }

        let compressedTimestampMs: number | undefined = undefined;
        if (isCompressed && lastGarminSec !== undefined) {
          const timeOffset5Bit = recordHeader & 0x1f;
          const maskedPrev = lastGarminSec & 0x1f;
          let deltaSec = timeOffset5Bit - maskedPrev;
          if (deltaSec < 0) deltaSec += 32;
          const reconstructedGarminSec: number = lastGarminSec + deltaSec;
          lastGarminSec = reconstructedGarminSec;
          compressedTimestampMs = (reconstructedGarminSec + GARMIN_EPOCH_OFFSET_SEC) * 1000;
        }

        const le = def.isLittleEndian;

        if (def.globalMsgNum === 20) {
          let timestampMs: number | undefined = compressedTimestampMs;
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
              const garminSec = view.getUint32(offset, le);
              if (garminSec !== INVALID_UINT32) {
                lastGarminSec = garminSec;
                timestampMs = (garminSec + GARMIN_EPOCH_OFFSET_SEC) * 1000;
              }
            } else if (field.fieldNum === 3 && field.size === 1) {
              const rawHr = view.getUint8(offset);
              if (rawHr !== INVALID_UINT8) heartRate = rawHr;
            } else if (field.fieldNum === 4 && field.size === 1) {
              const rawCadence = view.getUint8(offset);
              if (rawCadence !== INVALID_UINT8) {
                cadence = rawCadence > 0 && rawCadence < 120 ? rawCadence * 2 : rawCadence;
              }
            } else if (field.fieldNum === 7 && field.size === 2) {
              const rawPower = view.getUint16(offset, le);
              if (rawPower !== INVALID_UINT16) power = rawPower;
            } else if (field.fieldNum === 6 && field.size === 2) {
              const rawSpeed = view.getUint16(offset, le);
              if (rawSpeed !== INVALID_UINT16) speed = rawSpeed / 1000;
            } else if (field.fieldNum === 73 && field.size === 4) {
              const rawEnhancedSpeed = view.getUint32(offset, le);
              if (rawEnhancedSpeed !== INVALID_UINT32) speed = rawEnhancedSpeed / 1000;
            } else if (field.fieldNum === 5 && field.size === 4) {
              const rawDistance = view.getUint32(offset, le);
              if (rawDistance !== INVALID_UINT32) distance = rawDistance / 100;
            } else if (field.fieldNum === 2 && field.size === 2) {
              const rawAlt = view.getUint16(offset, le);
              if (rawAlt !== INVALID_UINT16) altitude = rawAlt / 5 - 500;
            } else if (field.fieldNum === 78 && field.size === 4) {
              const rawEnhancedAlt = view.getUint32(offset, le);
              if (rawEnhancedAlt !== INVALID_UINT32) altitude = rawEnhancedAlt / 5 - 500;
            } else if (field.fieldNum === 0 && field.size === 4) {
              const rawLat = view.getInt32(offset, le);
              if (rawLat !== INVALID_SINT32) lat = rawLat * (180 / 2147483648);
            } else if (field.fieldNum === 1 && field.size === 4) {
              const rawLon = view.getInt32(offset, le);
              if (rawLon !== INVALID_SINT32) lon = rawLon * (180 / 2147483648);
            }

            offset += field.size;
          }

          offset = Math.min(endOffset, offset + def.devDataByteSize);

          if (timestampMs !== undefined) {
            if (firstTimestampMs === undefined) firstTimestampMs = timestampMs;
            records.push({
              timestamp: timestampMs,
              timeOffsetSeconds: Math.round((timestampMs - firstTimestampMs) / 1000),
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
          for (const field of def.fields) {
            if (offset + field.size > endOffset) break;

            if (field.fieldNum === 7) {
              let rawVo2: number | undefined = undefined;
              if (field.size === 2) {
                const v = view.getUint16(offset, le);
                if (v !== INVALID_UINT16) rawVo2 = v;
              } else if (field.size === 4) {
                const v = view.getUint32(offset, le);
                if (v !== INVALID_UINT32) rawVo2 = v;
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
          offset = Math.min(endOffset, offset + def.devDataByteSize);
        } else {
          for (const field of def.fields) {
            if (offset + field.size > endOffset) break;
            if (field.fieldNum === 253 && field.size === 4) {
              const garminSec = view.getUint32(offset, le);
              if (garminSec !== INVALID_UINT32) lastGarminSec = garminSec;
            }
            offset += field.size;
          }
          offset = Math.min(endOffset, offset + def.devDataByteSize);
        }
      }
    } catch (err: unknown) {
      if (records.length === 0) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Berkas FIT terpotong atau korup saat parsing rekaman biner: ${message}`);
      }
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
