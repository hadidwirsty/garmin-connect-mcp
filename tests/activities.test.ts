import { describe, expect, it, vi } from "vitest";

import { createMcpTestHarness } from "./helpers/mcp-test-harness.js";
import { MockGarminClient } from "../src/client/mock-client.js";
import { registerActivityTools } from "../src/tools/activities.js";

import type { GarminHttpClient } from "../src/client/garmin-client.js";

describe("Activity Tools (TDD)", () => {
  it("harus mendaftarkan tool aktivitas dan mengembalikan daftar aktivitas lari", async () => {
    const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
    const harness = await createMcpTestHarness((s) => registerActivityTools(s, mockClient));

    try {
      const tools = await harness.listTools();
      const toolNames = new Set(tools.map((t) => t.name));
      expect(toolNames.has("garmin_search_activities")).toBe(true);
      expect(toolNames.has("garmin_get_activity_details")).toBe(true);
      expect(toolNames.has("garmin_compare_activities")).toBe(true);
      expect(toolNames.has("garmin_get_personal_records")).toBe(true);

      const result = await harness.callTool("garmin_search_activities", {
        activityType: "running",
        limit: 5,
      });

      const data = JSON.parse(result.content[0].text);
      expect(Array.isArray(data)).toBe(true);
      expect(data[0].activityName).toContain("Norwegian Singles");

      const compRes = await harness.callTool("garmin_compare_activities", {
        activityIdA: 1001,
        activityIdB: 1001,
      });
      const compData = JSON.parse(compRes.content[0].text);
      expect(compData.activityA).toBeDefined();
      expect(compData.comparisons.length).toBeGreaterThan(0);

      const prRes = await harness.callTool("garmin_get_personal_records", {
        limit: 10,
      });
      const prData = JSON.parse(prRes.content[0].text);
      expect(prData.records).toBeDefined();
      expect(Array.isArray(prData.records)).toBe(true);
    } finally {
      await harness.close();
    }
  });

  describe("garmin_search_activities Filters & Conversions (Fase 2d)", () => {
    it("harus menolak input bernilai negatif dengan pesan error jelas", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness((s) => registerActivityTools(s, mockClient));

      try {
        const resDist = await harness.callTool("garmin_search_activities", {
          minDistanceKm: -1,
        });
        expect(resDist.isError).toBe(true);
        expect(resDist.content[0].text).toContain("tidak boleh bernilai negatif");

        const resDur = await harness.callTool("garmin_search_activities", {
          minDurationMinutes: -10,
        });
        expect(resDur.isError).toBe(true);
        expect(resDur.content[0].text).toContain("tidak boleh bernilai negatif");

        const resElev = await harness.callTool("garmin_search_activities", {
          minElevationGainM: -5,
        });
        expect(resElev.isError).toBe(true);
        expect(resElev.content[0].text).toContain("tidak boleh bernilai negatif");
      } finally {
        await harness.close();
      }
    });

    it("harus menolak bila min > max", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness((s) => registerActivityTools(s, mockClient));

      try {
        const resDist = await harness.callTool("garmin_search_activities", {
          minDistanceKm: 15,
          maxDistanceKm: 10,
        });
        expect(resDist.isError).toBe(true);
        expect(resDist.content[0].text).toContain(
          "minDistanceKm tidak boleh lebih besar dari maxDistanceKm",
        );

        const resDur = await harness.callTool("garmin_search_activities", {
          minDurationMinutes: 60,
          maxDurationMinutes: 30,
        });
        expect(resDur.isError).toBe(true);
        expect(resDur.content[0].text).toContain(
          "minDurationMinutes tidak boleh lebih besar dari maxDurationMinutes",
        );

        const resElev = await harness.callTool("garmin_search_activities", {
          minElevationGainM: 500,
          maxElevationGainM: 100,
        });
        expect(resElev.isError).toBe(true);
        expect(resElev.content[0].text).toContain(
          "minElevationGainM tidak boleh lebih besar dari maxElevationGainM",
        );
      } finally {
        await harness.close();
      }
    });

    it("harus mengonversi satuan ramah LLM ke meter & detik serta membulatkannya dengan benar", async () => {
      let capturedParams: Record<string, unknown> | undefined;
      const fakeClient = {
        searchActivities: async (p: Record<string, unknown>) => {
          capturedParams = p;
          return { data: [] };
        },
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness((s) => registerActivityTools(s, fakeClient));

      try {
        await harness.callTool("garmin_search_activities", {
          minDistanceKm: 10.5,
          maxDistanceKm: 21.0975,
          minDurationMinutes: 45,
          maxDurationMinutes: 90.5,
          minElevationGainM: 50.4,
          maxElevationGainM: 200.6,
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
      } finally {
        await harness.close();
      }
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

      const harness = await createMcpTestHarness((s) => registerActivityTools(s, fakeClient));

      try {
        const res = await harness.callTool("garmin_search_activities", {
          activityType: "cycling",
          activitySubType: "trail_running",
        });

        expect(res.isError).toBe(true);
        expect(res.content[0].text).toContain("Parameter pencarian tidak valid (HTTP 400)");
        expect(res.content[0].text).toContain("tipe induk");
      } finally {
        await harness.close();
      }
    });
  });

  describe("garmin_get_personal_records Pagination", () => {
    it("harus menelusuri beberapa halaman (paginasi) hingga riwayat selesai dengan truncated: false", async () => {
      const recordedCalls: Array<{ start?: number; limit?: number }> = [];

      const fakeClient = {
        searchActivities: async (p: { start?: number; limit?: number }) => {
          recordedCalls.push({ start: p.start, limit: p.limit });
          if (p.start === 0) {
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

      const harness = await createMcpTestHarness((s) => registerActivityTools(s, fakeClient));

      try {
        const res = await harness.callTool("garmin_get_personal_records", {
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
      } finally {
        await harness.close();
      }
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

      const harness = await createMcpTestHarness((s) => registerActivityTools(s, fakeClient));

      try {
        const res = await harness.callTool("garmin_get_personal_records", {
          maxActivities: 150,
        });

        const data = JSON.parse(res.content[0].text);
        expect(recordedCalls).toEqual([
          { start: 0, limit: 99 },
          { start: 99, limit: 51 },
        ]);
        expect(data.totalActivitiesAnalyzed).toBe(150);
        expect(data.truncated).toBe(true);
      } finally {
        await harness.close();
      }
    });
  });

  describe("garmin_get_activity_details Decoupling Opt-in & Fallback (Commit 6)", () => {
    it("mode auto harus mencoba stream dan menyertakan fallbackReason bila beralih ke splits", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, mockClient),
        "test-optin",
      );

      try {
        const res = await harness.callTool("garmin_get_activity_details", {
          activityId: 1001,
          decouplingMethod: "auto",
        });
        const data = JSON.parse(res.content[0].text);
        expect(data.aerobicDecoupling).toBeDefined();
        expect(data.aerobicDecoupling.method).toBe("splits");
        expect(data.aerobicDecoupling.fallbackReason).toContain(
          "Stream telemetri FIT tidak tersedia",
        );
      } finally {
        await harness.close();
      }
    });
  });

  describe("Commit 9: Activity ID Coercion & Validation", () => {
    it("harus menerima angka DAN string numerik untuk activityId, dan menolak 'abc' dengan pesan jelas", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, mockClient),
        "test-id-coercion",
      );

      try {
        const resNum = await harness.callTool("garmin_get_activity_details", {
          activityId: 24945473206,
          decouplingMethod: "splits",
        });
        expect(resNum.isError).toBeFalsy();

        const resStr = await harness.callTool("garmin_get_activity_details", {
          activityId: "24945473206",
          decouplingMethod: "splits",
        });
        expect(resStr.isError).toBeFalsy();

        const resAbc = await harness.callTool("garmin_get_activity_details", {
          activityId: "abc",
          decouplingMethod: "splits",
        });
        expect(resAbc.isError).toBe(true);
        expect(resAbc.content[0].text).toContain("angka atau string numerik yang valid");
      } finally {
        await harness.close();
      }
    });

    it("harus mengonversi string numerik pada garmin_compare_activities (activityIdA dan activityIdB)", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, mockClient),
        "test-compare-coercion",
      );

      try {
        const res = await harness.callTool("garmin_compare_activities", {
          activityIdA: "1001",
          activityIdB: "1002",
        });
        expect(res.isError).toBeFalsy();

        const resAbc = await harness.callTool("garmin_compare_activities", {
          activityIdA: "invalid_id",
          activityIdB: 1002,
        });
        expect(resAbc.isError).toBe(true);
        expect(resAbc.content[0].text).toContain("angka atau string numerik yang valid");
      } finally {
        await harness.close();
      }
    });

    it("garmin_search_activities harus menerima fromDate/toDate sebagai alias startDate/endDate", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, mockClient),
        "test-search-alias",
      );

      try {
        const resAlias = await harness.callTool("garmin_search_activities", {
          fromDate: "2026-10-01",
          toDate: "2026-10-10",
          limit: 5,
        });
        expect(resAlias.isError).toBeFalsy();
      } finally {
        await harness.close();
      }
    });
  });

  describe("garmin_analyze_activity_window Gating Sandbox vs Live", () => {
    it("harus menghasilkan data sintetis di sandbox mode saat FIT kosong", async () => {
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

      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, sandboxClient),
        "test-act-sandbox",
      );

      try {
        const res = await harness.callTool("garmin_analyze_activity_window", {
          activityId: 1001,
          startOffsetSeconds: 0,
          durationSeconds: 120,
        });

        expect(res.isError).toBeFalsy();
        const data = JSON.parse(res.content[0].text);
        expect(data.window.durationSeconds).toBe(120);
        expect(data.metrics.averageHeartRate).toBeGreaterThan(0);
      } finally {
        await harness.close();
      }
    });

    it("harus melempar error di live mode saat FIT tidak memuat rekaman stream", async () => {
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([14, 32, 0, 0, 0, 0, 0, 0, 46, 70, 73, 84, 0, 0]).buffer,
        }),
        getHeartRateZones: vi.fn().mockResolvedValue({
          data: [{ zoneNumber: 1, floorBpm: 120 }],
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, liveClient),
        "test-act-live-empty",
      );

      try {
        const res = await harness.callTool("garmin_analyze_activity_window", {
          activityId: 1001,
          startOffsetSeconds: 0,
          durationSeconds: 120,
        });

        expect(res.isError).toBe(true);
        expect(res.content[0].text).toBe(
          "File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini",
        );
      } finally {
        await harness.close();
      }
    });

    it("harus melempar error di live mode saat parsing FIT gagal/korup", async () => {
      const liveClient = {
        isSandboxMode: false,
        downloadActivityFit: vi.fn().mockResolvedValue({
          data: new Uint8Array([1, 2, 3]).buffer,
        }),
        getHeartRateZones: vi.fn().mockResolvedValue({
          data: [{ zoneNumber: 1, floorBpm: 120 }],
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness(
        (s) => registerActivityTools(s, liveClient),
        "test-act-live-corrupt",
      );

      try {
        const res = await harness.callTool("garmin_analyze_activity_window", {
          activityId: 1001,
          startOffsetSeconds: 0,
          durationSeconds: 120,
        });

        expect(res.isError).toBe(true);
        expect(res.content[0].text).toContain("Gagal mem-parsing payload FIT:");
      } finally {
        await harness.close();
      }
    });
  });

  describe("Fase 4: Hardening Activity Tools (Propagasi Error FIT & Validasi Batas)", () => {
    it("harus mempropagasi alasan kegagalan FIT asli ke fallbackReason (auto) dan reliability.reasons (streams)", async () => {
      const mock = new MockGarminClient();
      const rateLimitedFitClient = {
        isSandboxMode: false,
        getActivityDetails: (id: number) => mock.getActivityDetails(id),
        downloadActivityFit: vi.fn().mockResolvedValue({
          error: true,
          errorCode: "RATE_LIMITED",
          statusCode: 429,
          message: "Rate limit FIT 429",
        }),
      } as unknown as GarminHttpClient;

      const harness = await createMcpTestHarness((s) =>
        registerActivityTools(s, rateLimitedFitClient),
      );
      try {
        const resAuto = await harness.callTool("garmin_get_activity_details", {
          activityId: 1001,
          decouplingMethod: "auto",
        });
        const dataAuto = JSON.parse(resAuto.content[0].text);
        expect(dataAuto.aerobicDecoupling.method).toBe("splits");
        expect(dataAuto.aerobicDecoupling.fallbackReason).toContain("Rate limit FIT 429");

        const resStreams = await harness.callTool("garmin_get_activity_details", {
          activityId: 1001,
          decouplingMethod: "streams",
        });
        const dataStreams = JSON.parse(resStreams.content[0].text);
        expect(dataStreams.aerobicDecoupling.reliability.reliable).toBe(false);
        expect(dataStreams.aerobicDecoupling.reliability.reasons[0]).toContain("Rate limit FIT 429");
      } finally {
        await harness.close();
      }
    });

    it("harus menolak segments > 100, boolean pada startOffsetSeconds, konflik tanggal di search, dan array filter > 50", async () => {
      const mockClient = new MockGarminClient() as unknown as GarminHttpClient;
      const harness = await createMcpTestHarness((s) => registerActivityTools(s, mockClient));

      try {
        const resBadSegments = await harness.callTool("garmin_analyze_activity_window", {
          activityId: 1001,
          startOffsetSeconds: 0,
          durationSeconds: 60,
          segments: 101,
        });
        expect(resBadSegments.isError).toBe(true);

        const resBoolOffset = await harness.callTool("garmin_analyze_activity_window", {
          activityId: 1001,
          startOffsetSeconds: true,
          durationSeconds: 60,
        });
        expect(resBoolOffset.isError).toBe(true);

        const resConflictDate = await harness.callTool("garmin_search_activities", {
          startDate: "2026-10-01",
          fromDate: "2026-10-02",
        });
        expect(resConflictDate.isError).toBe(true);

        const resReversedDate = await harness.callTool("garmin_search_activities", {
          startDate: "2026-10-10",
          endDate: "2026-10-01",
        });
        expect(resReversedDate.isError).toBe(true);

        const resTooManySubtypes = await harness.callTool("garmin_search_activities", {
          excludedActivitySubType: Array.from({ length: 51 }, (_, i) => `sub_${i}`),
        });
        expect(resTooManySubtypes.isError).toBe(true);
      } finally {
        await harness.close();
      }
    });
  });
});
