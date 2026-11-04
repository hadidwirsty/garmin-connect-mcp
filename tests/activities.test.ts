import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it, vi } from "vitest";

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

  describe("garmin_get_personal_records Pagination", () => {
    it("harus menelusuri beberapa halaman (paginasi) hingga riwayat selesai dengan truncated: false", async () => {
      const recordedCalls: Array<{ start?: number; limit?: number }> = [];

      const fakeClient = {
        searchActivities: async (p: { start?: number; limit?: number }) => {
          recordedCalls.push({ start: p.start, limit: p.limit });
          if (p.start === 0) {
            // Halaman 1: 99 aktivitas
            return {
              data: Array.from({ length: 99 }, (_, i) => ({
                activityId: 1000 + i,
                activityName: `Run ${i}`,
                distance: 5000,
                duration: 1500,
                startTimeLocal: "2026-05-01 07:00:00",
              })),
            };
          }
          if (p.start === 99) {
            // Halaman 2: 30 aktivitas (halaman terakhir)
            return {
              data: Array.from({ length: 30 }, (_, i) => ({
                activityId: 2000 + i,
                activityName: `Run ${99 + i}`,
                distance: 10000,
                duration: 3100,
                startTimeLocal: "2026-04-01 07:00:00",
              })),
            };
          }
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

      const res = await registeredTools["garmin_get_personal_records"].handler({
        maxActivities: 500,
      });

      const data = JSON.parse(res.content[0].text);
      expect(recordedCalls).toEqual([
        { start: 0, limit: 99 },
        { start: 99, limit: 99 },
      ]);
      expect(data.totalActivitiesAnalyzed).toBe(129);
      expect(data.truncated).toBe(false);
      expect(Array.isArray(data.records)).toBe(true);
      expect(data.records.length).toBeGreaterThan(0);
    });

    it("harus berhenti dan menandai truncated: true bila mencapai batas maxActivities", async () => {
      const recordedCalls: Array<{ start?: number; limit?: number }> = [];

      const fakeClient = {
        searchActivities: async (p: { start?: number; limit?: number }) => {
          recordedCalls.push({ start: p.start, limit: p.limit });
          const count = p.limit ?? 99;
          return {
            data: Array.from({ length: count }, (_, i) => ({
              activityId: 3000 + (p.start ?? 0) + i,
              activityName: `Run ${(p.start ?? 0) + i}`,
              distance: 5000,
              duration: 1500,
              startTimeLocal: "2026-05-01 07:00:00",
            })),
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

      const res = await registeredTools["garmin_get_personal_records"].handler({
        maxActivities: 150,
      });

      const data = JSON.parse(res.content[0].text);
      expect(recordedCalls).toEqual([
        { start: 0, limit: 99 },
        { start: 99, limit: 51 },
      ]);
      expect(data.totalActivitiesAnalyzed).toBe(150);
      expect(data.truncated).toBe(true);
    });
  });

  describe("garmin_get_activity_details Decoupling Opt-in & Fallback (Commit 6)", () => {
    it("mode auto harus mencoba stream dan menyertakan fallbackReason bila beralih ke splits", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const server = new McpServer({ name: "test-optin", version: "0.1.0" });
      registerActivityTools(server, mockClient);

      const registered = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const res = await registered["garmin_get_activity_details"].handler({
        activityId: 1001,
        decouplingMethod: "auto",
      });
      const data = JSON.parse(res.content[0].text);
      expect(data.aerobicDecoupling).toBeDefined();
      expect(data.aerobicDecoupling.method).toBe("splits");
      expect(data.aerobicDecoupling.fallbackReason).toContain("Stream telemetri FIT tidak tersedia");
    });
  });

  describe("Commit 9: Activity ID Coercion & Validation", () => {
    it("harus menerima angka DAN string numerik untuk activityId, dan menolak 'abc' dengan pesan jelas", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const server = new McpServer({ name: "test-id-coercion", version: "0.2.0" });
      registerActivityTools(server, mockClient);

      const callHandler = server.server._requestHandlers.get("tools/call")!;

      // 1. Terima angka murni
      const resNum = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_get_activity_details",
          arguments: { activityId: 24945473206, decouplingMethod: "splits" },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resNum.isError).toBeFalsy();

      // 2. Terima string numerik ("24945473206")
      const resStr = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_get_activity_details",
          arguments: { activityId: "24945473206", decouplingMethod: "splits" },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resStr.isError).toBeFalsy();

      // 3. Tolak string non-numerik ("abc") dengan pesan jelas
      const resAbc = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_get_activity_details",
          arguments: { activityId: "abc", decouplingMethod: "splits" },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resAbc.isError).toBe(true);
      expect(resAbc.content[0].text).toContain("angka atau string numerik yang valid");
    });

    it("harus mengonversi string numerik pada garmin_compare_activities (activityIdA dan activityIdB)", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const server = new McpServer({ name: "test-compare-coercion", version: "0.2.0" });
      registerActivityTools(server, mockClient);

      const callHandler = server.server._requestHandlers.get("tools/call")!;

      const res = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_compare_activities",
          arguments: { activityIdA: "1001", activityIdB: "1002" },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(res.isError).toBeFalsy();

      const resAbc = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_compare_activities",
          arguments: { activityIdA: "invalid_id", activityIdB: 1002 },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resAbc.isError).toBe(true);
      expect(resAbc.content[0].text).toContain("angka atau string numerik yang valid");
    });

    it("garmin_search_activities harus menerima fromDate/toDate sebagai alias startDate/endDate", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const server = new McpServer({ name: "test-search-alias", version: "0.2.0" });
      registerActivityTools(server, mockClient);

      const callHandler = server.server._requestHandlers.get("tools/call")!;

      const resAlias = (await callHandler({
        method: "tools/call",
        params: {
          name: "garmin_search_activities",
          arguments: { fromDate: "2026-10-01", toDate: "2026-10-10", limit: 5 },
        },
      })) as { isError?: boolean; content: Array<{ text: string }> };
      expect(resAlias.isError).toBeFalsy();
    });
  });

  describe("garmin_analyze_activity_window Gating Sandbox vs Live", () => {
    it("harus menghasilkan data sintetis di sandbox mode saat FIT kosong", async () => {
      const server = new McpServer({ name: "test-act-sandbox", version: "0.2.0" });
      const sandboxClient = {
        isSandboxMode: true,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
        getHeartRateZones: vi.fn().mockResolvedValue({
          data: [
            { zoneNumber: 1, floorBpm: 120 },
            { zoneNumber: 2, floorBpm: 140 },
            { zoneNumber: 3, floorBpm: 160 },
            { zoneNumber: 4, floorBpm: 175 },
            { zoneNumber: 5, floorBpm: 190 },
          ],
        }),
      } as unknown as GarminHttpClient;

      registerActivityTools(server, sandboxClient);
      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const res = await registeredTools["garmin_analyze_activity_window"].handler({
        activityId: 1001,
        startOffsetSeconds: 0,
        durationSeconds: 120,
      });

      expect(res.isError).toBeFalsy();
      const data = JSON.parse(res.content[0].text);
      expect(data.window.durationSeconds).toBe(120);
      expect(data.metrics.averageHeartRate).toBeGreaterThan(0);
    });

    it("harus melempar error di live mode saat FIT tidak memuat rekaman stream", async () => {
      const server = new McpServer({ name: "test-act-live-empty", version: "0.2.0" });
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
        getHeartRateZones: vi.fn().mockResolvedValue({
          data: [{ zoneNumber: 1, floorBpm: 120 }],
        }),
      } as unknown as GarminHttpClient;

      registerActivityTools(server, liveClient);
      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const res = await registeredTools["garmin_analyze_activity_window"].handler({
        activityId: 1001,
        startOffsetSeconds: 0,
        durationSeconds: 120,
      });

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toBe(
        "File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini",
      );
    });

    it("harus melempar error di live mode saat parsing FIT gagal/korup", async () => {
      const server = new McpServer({ name: "test-act-live-corrupt", version: "0.2.0" });
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([1, 2, 3]).buffer,
        }),
        getHeartRateZones: vi.fn().mockResolvedValue({
          data: [{ zoneNumber: 1, floorBpm: 120 }],
        }),
      } as unknown as GarminHttpClient;

      registerActivityTools(server, liveClient);
      const registeredTools = (
        server as unknown as {
          _registeredTools: Record<
            string,
            { handler: (args: unknown) => Promise<{ isError?: boolean; content: Array<{ text: string }> }> }
          >;
        }
      )._registeredTools;

      const res = await registeredTools["garmin_analyze_activity_window"].handler({
        activityId: 1001,
        startOffsetSeconds: 0,
        durationSeconds: 120,
      });

      expect(res.isError).toBe(true);
      expect(res.content[0].text).toContain("Gagal mem-parsing payload FIT:");
    });
  });
});
