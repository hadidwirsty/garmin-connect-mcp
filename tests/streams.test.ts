import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";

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

  describe("Synthetic Telemetry Fallback Gating (Sandbox vs Live Mode)", () => {
    it("harus menghasilkan data sintetis di sandbox mode saat file FIT tidak memuat data records", async () => {
      const server = new McpServer({ name: "test-sandbox", version: "0.2.0" });
      const sandboxClient = {
        isSandboxMode: true,
        downloadActivityFit: vi.fn().mockResolvedValue({
          // FIT header valid tanpa records (points = [])
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
      } as unknown as GarminHttpClient;

      registerStreamTools(server, sandboxClient);
      const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }> })._registeredTools;

      const res = await tools["garmin_get_activity_streams"].handler({
        activityId: 9901,
        sampling: "5s",
      });

      expect(res.isError).toBeFalsy();
      const parsed = JSON.parse(res.content[0].text);
      expect(parsed.records.length).toBeGreaterThan(0);
      expect(parsed.records[0].heartRate).toBeGreaterThanOrEqual(140);
    });

    it("harus melempar error eksplisit di live mode saat file FIT tidak memuat record (TIDAK BOLEH memalsukan data sintetis)", async () => {
      const server = new McpServer({ name: "test-live-empty", version: "0.2.0" });
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          // FIT header valid tanpa records (points = [])
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
      } as unknown as GarminHttpClient;

      registerStreamTools(server, liveClient);
      const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }> })._registeredTools;

      const res = await tools["garmin_get_activity_streams"].handler({
        activityId: 9902,
        sampling: "5s",
      });

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini",
      );
    });

    it("harus melempar error eksplisit di live mode saat parsing FIT gagal/korup", async () => {
      const server = new McpServer({ name: "test-live-corrupt", version: "0.2.0" });
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([1, 2, 3]).buffer, // buffer terlalu kecil
        }),
      } as unknown as GarminHttpClient;

      registerStreamTools(server, liveClient);
      const tools = (server as unknown as { _registeredTools: Record<string, { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }> })._registeredTools;

      const res = await tools["garmin_get_activity_streams"].handler({
        activityId: 9903,
        sampling: "5s",
      });

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("Gagal mem-parsing payload FIT:");
    });
  });
});
