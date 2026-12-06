/**
 * Skema input bersama dan helper validasi untuk MCP tools Garmin Connect.
 */

import { z } from "zod";

import { parseUtcDate } from "../client/range.js";

/**
 * Skema validasi tanggal kalender ketat (YYYY-MM-DD) dengan verifikasi kalender riil UTC.
 */
export const calendarDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Format tanggal harus YYYY-MM-DD")
  .refine((val) => {
    try {
      parseUtcDate(val);
      return true;
    } catch {
      return false;
    }
  }, "Nilai kalender tanggal tidak valid");

/**
 * Skema validasi bilangan bulat ketat yang menerima number atau string digit (menolak boolean/string kosong).
 */
export function createStrictIntSchema(
  fieldName: string,
  bounds: { min: number; max: number },
) {
  const invalidMsg = `${fieldName} harus berupa bilangan bulat yang valid`;
  return z.preprocess(
    (val) => {
      if (typeof val === "number") return val;
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (/^\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
      }
      return val;
    },
    z
      .number({ message: invalidMsg })
      .int(`${fieldName} harus berupa bilangan bulat`)
      .min(bounds.min, `${fieldName} minimal bernilai ${bounds.min}`)
      .max(bounds.max, `${fieldName} maksimal bernilai ${bounds.max}`),
  );
}

/**
 * Skema validasi Activity ID yang menerima tipe angka (number) maupun string numerik (mis. "24945473206").
 * Menolak boolean, string kosong, maupun string non-numerik ("abc") dengan pesan kesalahan yang jelas.
 */
export const createActivityIdSchema = (fieldName = "Garmin Activity ID") => {
  const invalidMsg = `${fieldName} harus berupa angka atau string numerik yang valid (contoh: 24945473206 atau "24945473206")`;
  return z.preprocess(
    (val) => {
      if (typeof val === "number") return val;
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (/^\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
      }
      return val;
    },
    z
      .number({ message: invalidMsg })
      .int(`${fieldName} harus berupa bilangan bulat`)
      .positive(`${fieldName} harus berupa bilangan positif`),
  );
};

/**
 * Definisi properti rentang tanggal yang menerima parameter utama (startDate/endDate)
 * maupun alias alternatif (fromDate/toDate) untuk seluruh tool berbasis rentang tanggal.
 * Wajib menyertakan tepat satu pasang rentang tanggal.
 */
export const dateRangeSchemaProps = {
  startDate: calendarDateSchema
    .optional()
    .describe(
      "Tanggal mulai rentang kalender (format YYYY-MM-DD). Nama parameter utama. Wajib menyertakan tepat satu pasang rentang tanggal (startDate & endDate, atau alias fromDate & toDate).",
    ),
  endDate: calendarDateSchema
    .optional()
    .describe(
      "Tanggal akhir rentang kalender (format YYYY-MM-DD). Nama parameter utama. Wajib menyertakan tepat satu pasang rentang tanggal (startDate & endDate, atau alias fromDate & toDate).",
    ),
  fromDate: calendarDateSchema
    .optional()
    .describe(
      "Alias alternatif untuk startDate (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal.",
    ),
  toDate: calendarDateSchema
    .optional()
    .describe(
      "Alias alternatif untuk endDate (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal.",
    ),
};

export interface DateRangeInputParams {
  startDate?: string;
  endDate?: string;
  fromDate?: string;
  toDate?: string;
  untilDate?: string;
}

function extractAndValidateDatePair(
  params: DateRangeInputParams,
): { start?: string; end?: string } | { error: string } {
  if (
    params.startDate &&
    params.fromDate &&
    params.startDate !== params.fromDate
  ) {
    return {
      error: `Konflik parameter tanggal mulai: startDate ("${params.startDate}") dan fromDate ("${params.fromDate}") bernilai berbeda. Harap gunakan salah satu pasangan parameter.`,
    };
  }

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

  if (start) {
    try {
      parseUtcDate(start);
    } catch (err: unknown) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (end) {
    try {
      parseUtcDate(end);
    } catch (err: unknown) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (start && end && start > end) {
    return {
      error: `Rentang tanggal tidak valid: tanggal mulai ("${start}") lebih besar dari tanggal akhir ("${end}"). Harap pastikan tanggal mulai mendahului atau sama dengan tanggal akhir.`,
    };
  }

  return { start, end };
}

/**
 * Menyelesaikan pasangan rentang tanggal wajib dari parameter utama (startDate/endDate)
 * atau alias (fromDate/toDate/untilDate).
 */
export function resolveDateRange(
  params: DateRangeInputParams,
): { start: string; end: string } | { error: string } {
  const hasAnyDate =
    Boolean(params.startDate) ||
    Boolean(params.endDate) ||
    Boolean(params.fromDate) ||
    Boolean(params.toDate) ||
    Boolean(params.untilDate);

  if (!hasAnyDate) {
    return {
      error:
        "Parameter rentang tanggal wajib disertakan. Harap sertakan tepat satu pasang rentang tanggal (startDate & endDate, atau fromDate & toDate) dalam format YYYY-MM-DD.",
    };
  }

  const extracted = extractAndValidateDatePair(params);
  if ("error" in extracted) {
    return extracted;
  }

  const { start, end } = extracted;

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

  return { start, end };
}

/**
 * Menyelesaikan rentang tanggal opsional (mengizinkan kosong atau salah satu sisi saja)
 * sambil tetap memvalidasi konflik alias, format kalender, dan urutan start <= end.
 */
export function resolveOptionalDateRange(
  params: DateRangeInputParams,
): { start?: string; end?: string } | { error: string } {
  return extractAndValidateDatePair(params);
}
