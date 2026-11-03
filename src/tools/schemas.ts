/**
 * Skema input bersama dan helper validasi untuk MCP tools Garmin Connect.
 */

import { z } from "zod";

/**
 * Skema validasi Activity ID yang menerima tipe angka (number) maupun string numerik (mis. "24945473206").
 * Menolak string non-numerik ("abc") dengan pesan kesalahan yang jelas dan ramah pengguna.
 */
export const createActivityIdSchema = (fieldName = "Garmin Activity ID") =>
  z.coerce
    .number({
      message: `${fieldName} harus berupa angka atau string numerik yang valid (contoh: 24945473206 atau "24945473206")`,
    })
    .int(`${fieldName} harus berupa bilangan bulat`)
    .positive(`${fieldName} harus berupa bilangan positif`);

/**
 * Definisi properti rentang tanggal yang menerima parameter utama (startDate/endDate)
 * maupun alias alternatif (fromDate/toDate) untuk seluruh tool berbasis rentang tanggal.
 */
export const dateRangeSchemaProps = {
  startDate: z
    .string()
    .optional()
    .describe("Tanggal mulai rentang kalender (format YYYY-MM-DD). Nama parameter utama."),
  endDate: z
    .string()
    .optional()
    .describe("Tanggal akhir rentang kalender (format YYYY-MM-DD). Nama parameter utama."),
  fromDate: z
    .string()
    .optional()
    .describe("Alias alternatif untuk startDate (format YYYY-MM-DD)."),
  toDate: z
    .string()
    .optional()
    .describe("Alias alternatif untuk endDate (format YYYY-MM-DD)."),
};

/**
 * Menyelesaikan pasangan rentang tanggal dari input yang mungkin menggunakan nama utama (startDate/endDate)
 * atau alias (fromDate/toDate/untilDate).
 */
export function resolveDateRange(params: {
  startDate?: string;
  endDate?: string;
  fromDate?: string;
  toDate?: string;
  untilDate?: string;
}): { start: string; end: string } | { error: string } {
  const start = params.startDate ?? params.fromDate;
  const end = params.endDate ?? params.toDate ?? params.untilDate;

  if (!start || !end) {
    return {
      error:
        "Parameter rentang tanggal tidak lengkap. Harap sertakan tanggal mulai (startDate atau alias fromDate) dan tanggal akhir (endDate atau alias toDate) dalam format YYYY-MM-DD.",
    };
  }

  return { start, end };
}
