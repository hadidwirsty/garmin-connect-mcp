import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  calendarDateSchema,
  createActivityIdSchema,
  dateRangeSchemaProps,
  resolveDateRange,
  resolveOptionalDateRange,
} from "../src/tools/schemas.js";

describe("resolveDateRange Parameter Validation (TDD Poin 2)", () => {
  it("(d) harus menolak jika tidak ada tanggal sama sekali dengan pesan error jelas", () => {
    const result = resolveDateRange({});
    expect("error" in result).toBe(true);
    if ("error" in result) {
      expect(result.error).toContain("Parameter rentang tanggal wajib disertakan");
      expect(result.error).toContain("tepat satu pasang");
    }
  });

  it("(a) harus menolak jika hanya satu ujung diberikan (hanya start tanpa end)", () => {
    // Hanya startDate
    const resOnlyStartDate = resolveDateRange({ startDate: "2026-10-01" });
    expect("error" in resOnlyStartDate).toBe(true);
    if ("error" in resOnlyStartDate) {
      expect(resOnlyStartDate.error).toContain("tanggal akhir belum diberikan");
    }

    // Hanya fromDate
    const resOnlyFromDate = resolveDateRange({ fromDate: "2026-10-01" });
    expect("error" in resOnlyFromDate).toBe(true);
    if ("error" in resOnlyFromDate) {
      expect(resOnlyFromDate.error).toContain("tanggal akhir belum diberikan");
    }
  });

  it("(a) harus menolak jika hanya satu ujung diberikan (hanya end tanpa start)", () => {
    // Hanya endDate
    const resOnlyEndDate = resolveDateRange({ endDate: "2026-10-15" });
    expect("error" in resOnlyEndDate).toBe(true);
    if ("error" in resOnlyEndDate) {
      expect(resOnlyEndDate.error).toContain("tanggal mulai belum diberikan");
    }

    // Hanya toDate
    const resOnlyToDate = resolveDateRange({ toDate: "2026-10-15" });
    expect("error" in resOnlyToDate).toBe(true);
    if ("error" in resOnlyToDate) {
      expect(resOnlyToDate.error).toContain("tanggal mulai belum diberikan");
    }

    // Hanya untilDate
    const resOnlyUntilDate = resolveDateRange({ untilDate: "2026-10-15" });
    expect("error" in resOnlyUntilDate).toBe(true);
    if ("error" in resOnlyUntilDate) {
      expect(resOnlyUntilDate.error).toContain("tanggal mulai belum diberikan");
    }
  });

  it("(b) harus menolak dua pasang parameter jika memiliki nilai berbeda (konflik start atau end)", () => {
    // Konflik tanggal mulai
    const resConflictStart = resolveDateRange({
      startDate: "2026-10-01",
      fromDate: "2026-10-02",
      endDate: "2026-10-15",
    });
    expect("error" in resConflictStart).toBe(true);
    if ("error" in resConflictStart) {
      expect(resConflictStart.error).toContain("Konflik parameter tanggal mulai");
      expect(resConflictStart.error).toContain("2026-10-01");
      expect(resConflictStart.error).toContain("2026-10-02");
    }

    // Konflik tanggal akhir
    const resConflictEnd = resolveDateRange({
      startDate: "2026-10-01",
      endDate: "2026-10-15",
      toDate: "2026-10-20",
    });
    expect("error" in resConflictEnd).toBe(true);
    if ("error" in resConflictEnd) {
      expect(resConflictEnd.error).toContain("Konflik parameter tanggal akhir");
      expect(resConflictEnd.error).toContain("endDate=\"2026-10-15\"");
      expect(resConflictEnd.error).toContain("toDate=\"2026-10-20\"");
    }
  });

  it("(b) harus menerima jika dua pasang diberikan dengan nilai yang sama persis", () => {
    const resSame = resolveDateRange({
      startDate: "2026-10-01",
      fromDate: "2026-10-01",
      endDate: "2026-10-15",
      toDate: "2026-10-15",
    });
    expect("error" in resSame).toBe(false);
    if (!("error" in resSame)) {
      expect(resSame.start).toBe("2026-10-01");
      expect(resSame.end).toBe("2026-10-15");
    }
  });

  it("(c) harus menolak jika start > end (tanggal mulai lebih besar dari tanggal akhir)", () => {
    const resInvalidOrder = resolveDateRange({
      startDate: "2026-10-20",
      endDate: "2026-10-01",
    });
    expect("error" in resInvalidOrder).toBe(true);
    if ("error" in resInvalidOrder) {
      expect(resInvalidOrder.error).toContain("lebih besar dari tanggal akhir");
      expect(resInvalidOrder.error).toContain("2026-10-20");
      expect(resInvalidOrder.error).toContain("2026-10-01");
    }
  });

  it("harus berhasil jika diberikan satu pasang valid startDate & endDate", () => {
    const res = resolveDateRange({
      startDate: "2026-10-01",
      endDate: "2026-10-10",
    });
    expect("error" in res).toBe(false);
    if (!("error" in res)) {
      expect(res.start).toBe("2026-10-01");
      expect(res.end).toBe("2026-10-10");
    }
  });

  it("harus berhasil jika diberikan satu pasang valid fromDate & toDate", () => {
    const res = resolveDateRange({
      fromDate: "2026-10-01",
      toDate: "2026-10-10",
    });
    expect("error" in res).toBe(false);
    if (!("error" in res)) {
      expect(res.start).toBe("2026-10-01");
      expect(res.end).toBe("2026-10-10");
    }
  });

  it("harus menolak tanggal kalender invalid dan path traversal di resolveDateRange maupun dateRangeSchemaProps", () => {
    const resInvalidCalendar = resolveDateRange({
      startDate: "2026-02-30",
      endDate: "2026-03-05",
    });
    expect("error" in resInvalidCalendar).toBe(true);

    const resTraversal = resolveDateRange({
      startDate: "../../etc/passwd",
      endDate: "2026-03-05",
    });
    expect("error" in resTraversal).toBe(true);

    const rangeSchema = z.object(dateRangeSchemaProps);
    expect(rangeSchema.safeParse({ startDate: "2026-02-30", endDate: "2026-03-05" }).success).toBe(
      false,
    );
    expect(calendarDateSchema.safeParse("2026-10-01").success).toBe(true);
    expect(calendarDateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(calendarDateSchema.safeParse("2026-10-01/../x").success).toBe(false);
  });

  it("createActivityIdSchema harus menolak boolean dan string kosong", () => {
    const schema = createActivityIdSchema("Garmin Activity ID");
    expect(schema.safeParse(24945473206).success).toBe(true);
    expect(schema.safeParse("24945473206").success).toBe(true);
    expect(schema.safeParse(true).success).toBe(false);
    expect(schema.safeParse("").success).toBe(false);
    expect(schema.safeParse("   ").success).toBe(false);
    expect(schema.safeParse("abc").success).toBe(false);
  });

  it("resolveOptionalDateRange harus mendukung tanggal opsional dan menolak konflik atau tanggal invalid", () => {
    expect(resolveOptionalDateRange({})).toEqual({});

    const validSingle = resolveOptionalDateRange({ fromDate: "2026-10-01" });
    expect(validSingle).toEqual({ start: "2026-10-01", end: undefined });

    const validPair = resolveOptionalDateRange({
      startDate: "2026-10-01",
      endDate: "2026-10-10",
    });
    expect(validPair).toEqual({ start: "2026-10-01", end: "2026-10-10" });

    const conflict = resolveOptionalDateRange({
      startDate: "2026-10-01",
      fromDate: "2026-10-02",
    });
    expect("error" in conflict).toBe(true);

    const invalidDate = resolveOptionalDateRange({ startDate: "2026-02-30" });
    expect("error" in invalidDate).toBe(true);

    const reversed = resolveOptionalDateRange({
      startDate: "2026-10-10",
      endDate: "2026-10-01",
    });
    expect("error" in reversed).toBe(true);
  });
});
