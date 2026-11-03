import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";

import { MockGarminClient } from "../src/client/mock-client.js";
import { registerWellnessTools } from "../src/tools/wellness.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Wellness Tools (TDD)", () => {
  it("harus mendaftarkan tool wellness dan menghasilkan DailyWellnessSnapshot komposit", async () => {
    const server = new McpServer({
      name: "test-garmin-mcp",
      version: "0.1.0",
    });

    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerWellnessTools(server, mockClient);

    // Dapatkan tool callback yang terdaftar
    const registeredTools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }> })._registeredTools;
    expect(registeredTools["garmin_get_daily_wellness_snapshot"]).toBeDefined();

    const result = await registeredTools["garmin_get_daily_wellness_snapshot"].handler({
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
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_steps_range", async () => {
    const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerWellnessTools(server, mockClient);

    const registeredTools = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }
        >;
      }
    )._registeredTools;

    expect(registeredTools["garmin_get_steps_range"]).toBeDefined();
    const result = await registeredTools["garmin_get_steps_range"].handler({
      startDate: "2026-10-01",
      endDate: "2026-10-05",
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0].totalSteps).toBe(11450);
    expect(parsed[0].totalDistance).toBe(9240);
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_hydration_range", async () => {
    const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerWellnessTools(server, mockClient);

    const registeredTools = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }
        >;
      }
    )._registeredTools;

    expect(registeredTools["garmin_get_hydration_range"]).toBeDefined();
    const result = await registeredTools["garmin_get_hydration_range"].handler({
      startDate: "2026-10-01",
      endDate: "2026-10-05",
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0].valueInML).toBe(2500);
    expect(parsed[0].goalInML).toBe(2400);
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_daily_summaries_range dalam mode compact & full", async () => {
    const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerWellnessTools(server, mockClient);

    const registeredTools = (
      server as unknown as {
        _registeredTools: Record<
          string,
          {
            handler: (args: unknown) => Promise<{
              isError?: boolean;
              content: Array<{ text: string }>;
            }>;
          }
        >;
      }
    )._registeredTools;

    expect(registeredTools["garmin_get_daily_summaries_range"]).toBeDefined();

    // 1. Default mode compact
    const resultCompact = await registeredTools["garmin_get_daily_summaries_range"].handler({
      startDate: "2026-10-01",
      endDate: "2026-10-05",
    });
    const parsedCompact = JSON.parse(resultCompact.content[0].text);
    expect(Array.isArray(parsedCompact)).toBe(true);
    expect(parsedCompact[0].calendarDate).toBe("2026-10-01");
    expect(parsedCompact[0].movement.totalSteps).toBe(11450);
    expect(parsedCompact[0].heartRate.restingHeartRate).toBe(48);
    // Verifikasi uuid dibuang dari mode compact untuk hemat token
    expect(parsedCompact[0].uuid).toBeUndefined();

    // 2. Mode full valid (<= 31 hari)
    const resultFull = await registeredTools["garmin_get_daily_summaries_range"].handler({
      startDate: "2026-10-01",
      endDate: "2026-10-15",
      mode: "full",
    });
    const parsedFull = JSON.parse(resultFull.content[0].text);
    expect(Array.isArray(parsedFull)).toBe(true);
    expect(parsedFull[0].calendarDate).toBe("2026-10-01");
    expect(parsedFull[0].uuid).toBe("mock-v2-uuid-1");

    // 3. Mode full ditolak bila > 31 hari
    const resultFullRejected = await registeredTools["garmin_get_daily_summaries_range"].handler({
      startDate: "2026-01-01",
      endDate: "2026-02-15", // 46 hari > 31 hari
      mode: "full",
    });
    expect(resultFullRejected.isError).toBe(true);
    expect(resultFullRejected.content[0].text).toContain(
      "Mode 'full' hanya diizinkan untuk rentang maksimal 31 hari",
    );
  });

  it("harus mendaftarkan dan mengeksekusi garmin_get_wellness_activities_range", async () => {
    const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerWellnessTools(server, mockClient);

    const registeredTools = (
      server as unknown as {
        _registeredTools: Record<
          string,
          { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }
        >;
      }
    )._registeredTools;

    expect(registeredTools["garmin_get_wellness_activities_range"]).toBeDefined();
    const result = await registeredTools["garmin_get_wellness_activities_range"].handler({
      fromDate: "2026-10-01",
      untilDate: "2026-10-05",
    });

    const parsed = JSON.parse(result.content[0].text);
    expect(Array.isArray(parsed)).toBe(true);
    expect(parsed[0].activityUuid).toBe("mock-wellness-uuid-1");
    expect(parsed[0].activityName).toBe("Morning Walk");
  });

  describe("Commit 9: Date Range Aliases across all range tools", () => {
    it("harus menerima startDate/endDate DAN fromDate/toDate untuk semua tool rentang", async () => {
      const server = new McpServer({ name: "test-aliases", version: "0.2.0" });
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      registerWellnessTools(server, mockClient);

      const callHandler = server.server._requestHandlers.get("tools/call")!;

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

      for (const toolName of rangeTools) {
        // 1. Panggil dengan startDate & endDate
        const resPrimary = (await callHandler({
          method: "tools/call",
          params: {
            name: toolName,
            arguments: { startDate: "2026-10-01", endDate: "2026-10-05" },
          },
        })) as { isError?: boolean; content: Array<{ text: string }> };
        expect(resPrimary.isError, `Gagal pada ${toolName} dengan startDate/endDate`).toBeFalsy();

        // 2. Panggil dengan alias fromDate & toDate
        const resAlias = (await callHandler({
          method: "tools/call",
          params: {
            name: toolName,
            arguments: { fromDate: "2026-10-01", toDate: "2026-10-05" },
          },
        })) as { isError?: boolean; content: Array<{ text: string }> };
        expect(resAlias.isError, `Gagal pada ${toolName} dengan fromDate/toDate`).toBeFalsy();

        // Hasil kedua pemanggilan harus ekuivalen
        expect(resAlias.content[0].text).toEqual(resPrimary.content[0].text);

        // 3. Panggil tanpa parameter tanggal harus ditolak dengan error yang jelas
        const resMissing = (await callHandler({
          method: "tools/call",
          params: {
            name: toolName,
            arguments: {},
          },
        })) as { isError?: boolean; content: Array<{ text: string }> };
        expect(resMissing.isError, `Seharusnya error saat missing dates pada ${toolName}`).toBe(true);
        expect(resMissing.content[0].text).toContain("rentang tanggal");
      }

      // Khusus garmin_get_wellness_activities_range: juga terima untilDate
      const resUntil = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_get_wellness_activities_range",
          arguments: { fromDate: "2026-10-01", untilDate: "2026-10-05" },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resUntil.isError).toBeFalsy();
    });

    it("deskripsi tool tidur dan HRV harus mencantumkan konvensi tanggal terbukti dari data nyata", () => {
      const server = new McpServer({ name: "test-desc", version: "0.2.0" });
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      registerWellnessTools(server, mockClient);

      const registered = (
        server as unknown as {
          _registeredTools: Record<string, { description?: string }>;
        }
      )._registeredTools;

      const sleepAndHrvTools = [
        "garmin_get_daily_wellness_snapshot",
        "garmin_get_sleep_details",
        "garmin_get_sleep_summaries_range",
        "garmin_get_hrv_data",
        "garmin_get_hrv_range",
      ];

      for (const name of sleepAndHrvTools) {
        const desc = registered[name].description ?? "";
        expect(desc).toContain("calendarDate");
        expect(desc).toContain("tanggal bangun");
        expect(desc).toContain("terbukti dari data nyata");
      }
    });
  });
});
