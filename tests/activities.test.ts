import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";

import { MockGarminClient } from "../src/client/mock-client.js";
import { registerActivityTools } from "../src/tools/activities.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Activity Tools (TDD)", () => {
  it("harus mendaftarkan tool aktivitas dan mengembalikan daftar aktivitas lari", async () => {
    const server = new McpServer({
      name: "test-garmin-mcp",
      version: "0.1.0",
    });

    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerActivityTools(server, mockClient);

    const registeredTools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }> })._registeredTools;
    expect(registeredTools["garmin_search_activities"]).toBeDefined();
    expect(registeredTools["garmin_get_activity_details"]).toBeDefined();
    expect(registeredTools["garmin_compare_activities"]).toBeDefined();
    expect(registeredTools["garmin_get_personal_records"]).toBeDefined();

    const result = await registeredTools["garmin_search_activities"].handler({
      activityType: "running",
      limit: 5,
    });

    const data = JSON.parse(result.content[0].text);
    expect(Array.isArray(data)).toBe(true);
    expect(data[0].activityName).toContain("Norwegian Singles");

    // Uji tool komparasi aktivitas
    const compRes = await registeredTools["garmin_compare_activities"].handler({
      activityIdA: 1001,
      activityIdB: 1001,
    });
    const compData = JSON.parse(compRes.content[0].text);
    expect(compData.activityA).toBeDefined();
    expect(compData.comparisons.length).toBeGreaterThan(0);

    // Uji tool personal records
    const prRes = await registeredTools["garmin_get_personal_records"].handler({
      limit: 10,
    });
    const prData = JSON.parse(prRes.content[0].text);
    expect(prData.records).toBeDefined();
    expect(Array.isArray(prData.records)).toBe(true);
  });

  describe("garmin_search_activities Filters & Conversions (Fase 2d)", () => {
    it("harus menolak input bernilai negatif dengan pesan error jelas", async () => {
      const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      registerActivityTools(server, mockClient);

      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const resDist = await registeredTools["garmin_search_activities"].handler({
        minDistanceKm: -1,
      });
      expect(resDist.isError).toBe(true);
      expect(resDist.content[0].text).toContain("tidak boleh bernilai negatif");

      const resDur = await registeredTools["garmin_search_activities"].handler({
        minDurationMinutes: -10,
      });
      expect(resDur.isError).toBe(true);
      expect(resDur.content[0].text).toContain("tidak boleh bernilai negatif");

      const resElev = await registeredTools["garmin_search_activities"].handler({
        minElevationGainM: -5,
      });
      expect(resElev.isError).toBe(true);
      expect(resElev.content[0].text).toContain("tidak boleh bernilai negatif");
    });

    it("harus menolak bila min > max", async () => {
      const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      registerActivityTools(server, mockClient);

      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const resDist = await registeredTools["garmin_search_activities"].handler({
        minDistanceKm: 15,
        maxDistanceKm: 10,
      });
      expect(resDist.isError).toBe(true);
      expect(resDist.content[0].text).toContain("minDistanceKm tidak boleh lebih besar dari maxDistanceKm");

      const resDur = await registeredTools["garmin_search_activities"].handler({
        minDurationMinutes: 60,
        maxDurationMinutes: 30,
      });
      expect(resDur.isError).toBe(true);
      expect(resDur.content[0].text).toContain("minDurationMinutes tidak boleh lebih besar dari maxDurationMinutes");

      const resElev = await registeredTools["garmin_search_activities"].handler({
        minElevationGainM: 500,
        maxElevationGainM: 100,
      });
      expect(resElev.isError).toBe(true);
      expect(resElev.content[0].text).toContain("minElevationGainM tidak boleh lebih besar dari maxElevationGainM");
    });

    it("harus mengonversi satuan ramah LLM ke meter & detik serta membulatkannya dengan benar", async () => {
      let capturedParams: Record<string, unknown> | undefined;
      const fakeClient = {
        searchActivities: async (p: Record<string, unknown>) => {
          capturedParams = p;
          return { data: [] };
        },
      } as unknown as GarminHttpClient;

      const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
      registerActivityTools(server, fakeClient);

      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      await registeredTools["garmin_search_activities"].handler({
        minDistanceKm: 10.5, // -> 10500 m
        maxDistanceKm: 21.0975, // -> 21098 m (round)
        minDurationMinutes: 45, // -> 2700 s
        maxDurationMinutes: 90.5, // -> 5430 s (round)
        minElevationGainM: 50.4, // -> 50 m
        maxElevationGainM: 200.6, // -> 201 m
        eventType: "race",
        favorite: 1,
        excludedActivitySubType: ["treadmill_running"],
        requiredField: ["avgPower"],
      });

      expect(capturedParams).toBeDefined();
      expect(capturedParams?.minDistance).toBe(10500);
      expect(capturedParams?.maxDistance).toBe(21098);
      expect(capturedParams?.minDuration).toBe(2700);
      expect(capturedParams?.maxDuration).toBe(5430);
      expect(capturedParams?.minElevation).toBe(50);
      expect(capturedParams?.maxElevation).toBe(201);
      expect(capturedParams?.eventType).toBe("race");
      expect(capturedParams?.favorite).toBe(1);
      expect(capturedParams?.excludedActivitySubType).toEqual(["treadmill_running"]);
      expect(capturedParams?.requiredField).toEqual(["avgPower"]);
    });

    it("harus meneruskan pesan error HTTP 400 dengan penjelasan ramah", async () => {
      const fakeClient = {
        searchActivities: async () => {
          return {
            error: true,
            statusCode: 400,
            message: "Bad Request: invalid combination of activityType and activitySubType",
          };
        },
      } as unknown as GarminHttpClient;

      const server = new McpServer({ name: "test-garmin-mcp", version: "0.1.0" });
      registerActivityTools(server, fakeClient);

      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const res = await registeredTools["garmin_search_activities"].handler({
        activityType: "cycling",
        activitySubType: "trail_running",
      });

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("Parameter pencarian tidak valid (HTTP 400)");
      expect(res.content[0].text).toContain("tipe induk");
    });
  });
});
