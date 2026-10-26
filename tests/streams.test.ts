import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";

import { MockGarminClient } from "../src/client/mock-client.js";
import { registerStreamTools } from "../src/tools/streams.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Stream Tools (TDD)", () => {
  it("harus mendaftarkan tool telemetri stream dan mengembalikan data ter-downsample", async () => {
    const server = new McpServer({
      name: "test-garmin-mcp",
      version: "0.1.0",
    });

    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    registerStreamTools(server, mockClient);

    const registeredTools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }> })._registeredTools;
    expect(registeredTools["garmin_get_activity_streams"]).toBeDefined();

    const result = await registeredTools["garmin_get_activity_streams"].handler({
      activityId: 1789234501,
      sampling: "5s",
    });

    const data = JSON.parse(result.content[0].text);
    expect(data.activityId).toBe(1789234501);
    expect(data.summary).toBeDefined();
    expect(data.records).toBeDefined();
    expect(data.summary.samplingInterval).toBe("5s");
  });
});
