/**
 * Tipe input aktivitas generik dan konstanta konvensi sports science bersama untuk modul analitik FIT.
 */

import type { GarminActivitySummary } from "../types/garmin-api.js";

export type ActivityRawInput = GarminActivitySummary | Record<string, unknown>;

/**
 * KONVENSI ambang batas untuk analisis Aerobic Decoupling (Cardiac Drift).
 * Ditulis sebagai konvensi metodologi endurance sports science (misal: Joe Friel / TrainingPeaks), bukan fakta mutlak.
 */
export const CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS = 0.5; // Kecepatan di bawah 0.5 m/s (~33 min/km) dikategorikan berhenti/jeda
export const CONVENTIONAL_MIN_MOVING_DURATION_SECONDS = 1200; // Minimal 20 menit (1200 detik) durasi bergerak untuk drift yang stabil
export const CONVENTIONAL_MAX_SPEED_CV = 0.15; // Maksimal 15% koefisien variasi kecepatan (CV = stdDev / mean) untuk steady-state run
export const CONVENTIONAL_MAX_MISSING_HR_RATIO = 0.15; // Maksimal 15% proporsi sampel bergerak tanpa data HR sebelum dianggap tidak andal
export const CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS = 15; // Ambang toleransi celah rekaman/jeda (auto-pause); selisih waktu di atas ini dibatasi ke 1 detik

/**
 * Helper untuk mengambil nilai numerik atau generik dari objek aktivitas dengan fallback array keys.
 */
export function getActivityValue<T = unknown>(
  record: ActivityRawInput,
  keys: string[],
): T | undefined {
  const dict = record as Record<string, unknown>;
  for (const k of keys) {
    const val = dict[k];
    if (val !== undefined && val !== null) {
      return val as T;
    }
  }
  return undefined;
}
