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
 * Wajib menyertakan tepat satu pasang rentang tanggal.
 */
export const dateRangeSchemaProps = {
  startDate: z
    .string()
    .optional()
    .describe(
      "Tanggal mulai rentang kalender (format YYYY-MM-DD). Nama parameter utama. Wajib menyertakan tepat satu pasang rentang tanggal (startDate & endDate, atau alias fromDate & toDate).",
    ),
  endDate: z
    .string()
    .optional()
    .describe(
      "Tanggal akhir rentang kalender (format YYYY-MM-DD). Nama parameter utama. Wajib menyertakan tepat satu pasang rentang tanggal (startDate & endDate, atau alias fromDate & toDate).",
    ),
  fromDate: z
    .string()
    .optional()
    .describe(
      "Alias alternatif untuk startDate (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal.",
    ),
  toDate: z
    .string()
    .optional()
    .describe(
      "Alias alternatif untuk endDate (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal.",
    ),
};

/**
 * Menyelesaikan pasangan rentang tanggal dari input yang mungkin menggunakan nama utama (startDate/endDate)
 * atau alias (fromDate/toDate/untilDate).
 * Menolak jika tidak ada tanggal sama sekali, hanya satu ujung diberikan, dua pasang bernilai konflik/berbeda,
 * atau tanggal mulai mendahului tanggal akhir (start > end).
 */
export function resolveDateRange(params: {
  startDate?: string;
  endDate?: string;
  fromDate?: string;
  toDate?: string;
  untilDate?: string;
}): { start: string; end: string } | { error: string } {
  const hasAnyDate =
    Boolean(params.startDate) ||
    Boolean(params.endDate) ||
    Boolean(params.fromDate) ||
    Boolean(params.toDate) ||
    Boolean(params.untilDate);

  // (d) Tidak ada tanggal sama sekali
  if (!hasAnyDate) {
    return {
      error:
        "Parameter rentang tanggal wajib disertakan. Harap sertakan tepat satu pasang rentang tanggal (startDate & endDate, atau fromDate & toDate) dalam format YYYY-MM-DD.",
    };
  }

  // (b) Periksa konflik dua pasang dengan nilai berbeda pada tanggal mulai
  if (
    params.startDate &&
    params.fromDate &&
    params.startDate !== params.fromDate
  ) {
    return {
      error: `Konflik parameter tanggal mulai: startDate ("${params.startDate}") dan fromDate ("${params.fromDate}") bernilai berbeda. Harap gunakan salah satu pasangan parameter.`,
    };
  }

  // (b) Periksa konflik dua pasang dengan nilai berbeda pada tanggal akhir
  const endValues = [
    params.endDate ? { name: "endDate", val: params.endDate } : null,
    params.toDate ? { name: "toDate", val: params.toDate } : null,
    params.untilDate ? { name: "untilDate", val: params.untilDate } : null,
  ].filter((x): x is { name: string; val: string } => x !== null);

  if (endValues.length > 1) {
    const firstVal = endValues[0].val;
    const hasConflict = endValues.some((x) => x.val !== firstVal);
    if (hasConflict) {
      const details = endValues.map((x) => `${x.name}="${x.val}"`).join(", ");
      return {
        error: `Konflik parameter tanggal akhir: nilai berbeda diberikan (${details}). Harap gunakan salah satu pasangan parameter.`,
      };
    }
  }

  const start = params.startDate ?? params.fromDate;
  const end = params.endDate ?? params.toDate ?? params.untilDate;

  // (a) Hanya satu ujung diberikan
  if (!start && end) {
    return {
      error:
        "Parameter rentang tanggal tidak lengkap: tanggal mulai belum diberikan. Harap sertakan pasangan tanggal mulai (startDate atau alias fromDate) dalam format YYYY-MM-DD.",
    };
  }
  if (start && !end) {
    return {
      error:
        "Parameter rentang tanggal tidak lengkap: tanggal akhir belum diberikan. Harap sertakan pasangan tanggal akhir (endDate atau alias toDate) dalam format YYYY-MM-DD.",
    };
  }

  if (!start || !end) {
    return {
      error:
        "Parameter rentang tanggal tidak lengkap. Harap sertakan tepat satu pasang rentang tanggal (startDate & endDate, atau fromDate & toDate) dalam format YYYY-MM-DD.",
    };
  }

  // (c) start > end
  if (start > end) {
    return {
      error: `Rentang tanggal tidak valid: tanggal mulai ("${start}") lebih besar dari tanggal akhir ("${end}"). Harap pastikan tanggal mulai mendahului atau sama dengan tanggal akhir.`,
    };
  }

  return { start, end };
}
