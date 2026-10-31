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
});
