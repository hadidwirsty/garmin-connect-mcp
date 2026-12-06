import { describe, expect, it, vi } from "vitest";

import { createMcpTestHarness } from "./helpers/mcp-test-harness.js";
import { MockGarminClient } from "../src/client/mock-client.js";
import { registerWellnessTools } from "../src/tools/wellness.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Wellness Tools (TDD)", () => {
  it("harus mendaftarkan tool wellness dan menghasilkan DailyWellnessSnapshot komposit", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_daily_wellness_snapshot")).toBe(true);

      const result = await harness.callTool("garmin_get_daily_wellness_snapshot", {
        date: "2026-10-25",
      });

      expect(result.content).toBeDefined();
      const data = JSON.parse(result.content[0].text);

      expect(data.calendarDate).toBe("2026-10-25");
      expect(data.restingHeartRate).toBe(48);
      expect(data.bodyBattery.charged).toBe(68);
      expect(data.sleep.score).toBe(88);
      expect(data.hrv.status).toBe("BALANCED");
      expect(data.hrv.nightlyAverage).toBe(68);
      expect(data.steps).toBe(11450);
    } finally {
      await harness.close();
    }
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_steps_range", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_steps_range")).toBe(true);

      const result = await harness.callTool("garmin_get_steps_range", {
        startDate: "2026-10-01",
        endDate: "2026-10-05",
      });

      const parsed = JSON.parse(result.content[0].text);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].totalSteps).toBe(11450);
      expect(parsed[0].totalDistance).toBe(9240);
    } finally {
      await harness.close();
    }
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_hydration_range", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_hydration_range")).toBe(true);

      const result = await harness.callTool("garmin_get_hydration_range", {
        startDate: "2026-10-01",
        endDate: "2026-10-05",
      });

      const parsed = JSON.parse(result.content[0].text);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].valueInML).toBe(2500);
      expect(parsed[0].goalInML).toBe(2400);
    } finally {
      await harness.close();
    }
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_daily_summaries_range dalam mode compact & full", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_daily_summaries_range")).toBe(true);

      const resultCompact = await harness.callTool("garmin_get_daily_summaries_range", {
        startDate: "2026-10-01",
        endDate: "2026-10-05",
      });
      const parsedCompact = JSON.parse(resultCompact.content[0].text);
      expect(Array.isArray(parsedCompact)).toBe(true);
      expect(parsedCompact[0].calendarDate).toBe("2026-10-01");
      expect(parsedCompact[0].movement.totalSteps).toBe(11450);
      expect(parsedCompact[0].heartRate.restingHeartRate).toBe(48);
      expect(parsedCompact[0].uuid).toBeUndefined();

      const resultFull = await harness.callTool("garmin_get_daily_summaries_range", {
        startDate: "2026-10-01",
        endDate: "2026-10-15",
        mode: "full",
      });
      const parsedFull = JSON.parse(resultFull.content[0].text);
      expect(Array.isArray(parsedFull)).toBe(true);
      expect(parsedFull[0].calendarDate).toBe("2026-10-01");
      expect(parsedFull[0].uuid).toBe("mock-v2-uuid-1");

      const resultFullRejected = await harness.callTool("garmin_get_daily_summaries_range", {
        startDate: "2026-01-01",
        endDate: "2026-02-15",
        mode: "full",
      });
      expect(resultFullRejected.isError).toBe(true);
      expect(resultFullRejected.content[0].text).toContain(
        "Mode 'full' hanya diizinkan untuk rentang maksimal 31 hari",
      );
    } finally {
      await harness.close();
    }
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_wellness_activities_range", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_wellness_activities_range")).toBe(true);

      const result = await harness.callTool("garmin_get_wellness_activities_range", {
        fromDate: "2026-10-01",
        untilDate: "2026-10-05",
      });

      const parsed = JSON.parse(result.content[0].text);
      expect(Array.isArray(parsed)).toBe(true);
      expect(parsed[0].activityUuid).toBe("mock-wellness-uuid-1");
      expect(parsed[0].activityName).toBe("Morning Walk");
    } finally {
      await harness.close();
    }
  });

  describe("Commit 9: Date Range Aliases across all range tools", () => {
    it("harus menerima startDate/endDate DAN fromDate/toDate untuk semua tool rentang", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerWellnessTools(s, mockClient),
        "test-aliases",
      );

      const rangeTools = [
        "garmin_get_sleep_summaries_range",
        "garmin_get_hrv_range",
        "garmin_get_body_battery",
        "garmin_get_stress_range",
        "garmin_get_weight_data",
        "garmin_get_steps_range",
        "garmin_get_hydration_range",
        "garmin_get_daily_summaries_range",
        "garmin_get_wellness_activities_range",
      ];

      try {
        for (const toolName of rangeTools) {
          const resPrimary = await harness.callTool(toolName, {
            startDate: "2026-10-01",
            endDate: "2026-10-05",
          });
          expect(resPrimary.isError, `Gagal pada ${toolName} dengan startDate/endDate`).toBeFalsy();

          const resAlias = await harness.callTool(toolName, {
            fromDate: "2026-10-01",
            toDate: "2026-10-05",
          });
          expect(resAlias.isError, `Gagal pada ${toolName} dengan fromDate/toDate`).toBeFalsy();
          expect(resAlias.content[0].text).toEqual(resPrimary.content[0].text);

          const resMissing = await harness.callTool(toolName, {});
          expect(
            resMissing.isError,
            `Seharusnya error saat missing dates pada ${toolName}`,
          ).toBe(true);
          expect(resMissing.content[0].text).toContain("rentang tanggal");
        }

        const resUntil = await harness.callTool("garmin_get_wellness_activities_range", {
          fromDate: "2026-10-01",
          untilDate: "2026-10-05",
        });
        expect(resUntil.isError).toBeFalsy();
      } finally {
        await harness.close();
      }
    });

    it("deskripsi tool tidur dan HRV harus mencantumkan konvensi tanggal terbukti dari data nyata", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerWellnessTools(s, mockClient),
        "test-desc",
      );

      try {
        const tools = await harness.listTools();
        const descByName = new Map(tools.map((t) => [t.name, t.description ?? ""]));

        const sleepAndHrvTools = [
          "garmin_get_daily_wellness_snapshot",
          "garmin_get_sleep_details",
          "garmin_get_sleep_summaries_range",
          "garmin_get_hrv_data",
          "garmin_get_hrv_range",
        ];

        for (const name of sleepAndHrvTools) {
          const desc = descByName.get(name) ?? "";
          expect(desc).toContain("calendarDate");
          expect(desc).toContain("tanggal bangun");
          expect(desc).toContain("terbukti dari data nyata");
        }
      } finally {
        await harness.close();
      }
    });
  });

  describe("Fase 4: Hardening Wellness Tools (Error Handling & Validasi Input)", () => {
    it("harus mengembalikan isError: true jika seluruh 4 sumber pada snapshot gagal (bukan angka nol palsu)", async () => {
      const failingClient = {
        getDailySummary: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "AUTH_KEY_REJECTED",
          statusCode: 401,
          message: "API Key ditolak",
        }),
        getBodyBattery: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "RATE_LIMITED",
          statusCode: 429,
          message: "Rate limited",
        }),
        getSleep: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "NETWORK_ERROR",
          message: "Timeout",
        }),
        getHrv: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "UPSTREAM_ERROR",
          statusCode: 502,
          message: "Bad Gateway",
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness((s) => registerWellnessTools(s, failingClient));
      try {
        const res = await harness.callTool("garmin_get_daily_wellness_snapshot", {
          date: "2026-10-25",
        });
        expect(res.isError).toBe(true);
        expect(res.content[0].text).toContain("API Key ditolak");
      } finally {
        await harness.close();
      }
    });

    it("harus menyertakan partialErrors pada snapshot jika hanya sebagian sumber gagal", async () => {
      const mock = new MockGarminClient();
      const partialClient = {
        getDailySummary: (d: string) => mock.getDailySummary(d),
        getBodyBattery: (s: string, e: string, c?: number) => mock.getBodyBattery(s, e, c),
        getSleep: (d: string) => mock.getSleep(d),
        getHrv: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "UPSTREAM_ERROR",
          statusCode: 503,
          message: "HRV service unavailable",
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness((s) => registerWellnessTools(s, partialClient));
      try {
        const res = await harness.callTool("garmin_get_daily_wellness_snapshot", {
          date: "2026-10-25",
        });
        expect(res.isError).toBeFalsy();
        const data = JSON.parse(res.content[0].text);
        expect(data.steps).toBe(11450);
        expect(data.partialErrors).toEqual([
          { source: "hrv", message: "HRV service unavailable" },
        ]);
      } finally {
        await harness.close();
      }
    });

    it("harus menolak tanggal kalender invalid di single-date tool dan daily_summaries_range serta chunks > 96", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness((s) => registerWellnessTools(s, mockClient));

      try {
        const badSleepDate = await harness.callTool("garmin_get_sleep_details", {
          date: "2026-02-30",
        });
        expect(badSleepDate.isError).toBe(true);

        const badTraversalDate = await harness.callTool("garmin_get_hrv_data", {
          date: "../userprofile",
        });
        expect(badTraversalDate.isError).toBe(true);

        const badRangeDate = await harness.callTool("garmin_get_daily_summaries_range", {
          startDate: "2026-02-30",
          endDate: "2026-03-05",
        });
        expect(badRangeDate.isError).toBe(true);

        const badChunks = await harness.callTool("garmin_get_body_battery", {
          startDate: "2026-10-01",
          endDate: "2026-10-05",
          chunks: 999,
        });
        expect(badChunks.isError).toBe(true);
      } finally {
        await harness.close();
      }
    });

    it("harus menyaring elemen null pada bodyBatteryValuesArray agar lowest tidak terdistorsi menjadi 0", async () => {
      const baseClient = new MockGarminClient();
      const nullBbClient = {
        getDailySummary: (d: string) => baseClient.getDailySummary(d),
        getSleep: (d: string) => baseClient.getSleep(d),
        getHrv: (d: string) => baseClient.getHrv(d),
        getBodyBattery: vi.fn().mockResolvedValue({
          data: [
            {
              charged: 30,
              drained: 20,
              bodyBatteryValuesArray: [
                [1700000000000, 65],
                [1700003600000, null],
                [1700007200000, 42],
              ],
            },
          ],
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness((s) => registerWellnessTools(s, nullBbClient));
      try {
        const res = await harness.callTool("garmin_get_daily_wellness_snapshot", {
          date: "2026-10-25",
        });
        expect(res.isError).toBeFalsy();
        const data = JSON.parse(res.content[0].text);
        expect(data.bodyBattery.highest).toBe(65);
        expect(data.bodyBattery.lowest).toBe(42);
        expect(data.bodyBattery.latest).toBe(42);
      } finally {
        await harness.close();
      }
    });
  });
});
