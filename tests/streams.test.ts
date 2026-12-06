import { describe, expect, it, vi } from "vitest";

import { createMcpTestHarness } from "./helpers/mcp-test-harness.js";
import { MockGarminClient } from "../src/client/mock-client.js";
import { registerStreamTools } from "../src/tools/streams.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Stream Tools (TDD)", () => {
  it("harus mendaftarkan tool telemetri stream dan mengembalikan data ter-downsample", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerStreamTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      expect(tools.some((t) => t.name === "garmin_get_activity_streams")).toBe(true);

      const result = await harness.callTool("garmin_get_activity_streams", {
        activityId: 1789234501,
        sampling: "5s",
      });

      const data = JSON.parse(result.content[0].text);
      expect(data.activityId).toBe(1789234501);
      expect(data.summary).toBeDefined();
      expect(data.records).toBeDefined();
      expect(data.summary.samplingInterval).toBe("5s");
    } finally {
      await harness.close();
    }
  });

  describe("Synthetic Telemetry Fallback Gating (Sandbox vs Live Mode)", () => {
    it("harus menghasilkan data sintetis di sandbox mode saat file FIT tidak memuat data records", async () => {
      const sandboxClient = {
        isSandboxMode: true,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness(
        (s) => registerStreamTools(s, sandboxClient),
        "test-sandbox",
      );

      try {
        const res = await harness.callTool("garmin_get_activity_streams", {
          activityId: 9901,
          sampling: "5s",
        });

        expect(res.isError).toBeFalsy();
        const parsed = JSON.parse(res.content[0].text);
        expect(parsed.records.length).toBeGreaterThan(0);
        expect(parsed.records[0].heartRate).toBeGreaterThanOrEqual(140);
      } finally {
        await harness.close();
      }
    });

    it("harus melempar error eksplisit di live mode saat file FIT tidak memuat record (TIDAK BOLEH memalsukan data sintetis)", async () => {
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness(
        (s) => registerStreamTools(s, liveClient),
        "test-live-empty",
      );

      try {
        const res = await harness.callTool("garmin_get_activity_streams", {
          activityId: 9902,
          sampling: "5s",
        });

        expect(res.isError).toBe(true);
        expect(res.content[0].text).toBe(
          "File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini",
        );
      } finally {
        await harness.close();
      }
    });

    it("harus melempar error eksplisit di live mode saat parsing FIT gagal/korup", async () => {
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([1, 2, 3]).buffer,
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness(
        (s) => registerStreamTools(s, liveClient),
        "test-live-corrupt",
      );

      try {
        const res = await harness.callTool("garmin_get_activity_streams", {
          activityId: 9903,
          sampling: "5s",
        });

        expect(res.isError).toBe(true);
        expect(res.content[0].text).toContain("Gagal mem-parsing payload FIT:");
      } finally {
        await harness.close();
      }
    });
  });
});
