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
});
