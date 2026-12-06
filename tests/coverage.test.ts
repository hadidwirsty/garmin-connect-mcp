import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { createMcpTestHarness } from "./helpers/mcp-test-harness.js";
import { GarminHttpClient } from "../src/client/garmin-client.js";
import { GARMIN_ENDPOINTS } from "../src/client/endpoints.js";
import { registerActivityTools } from "../src/tools/activities.js";
import {
  ALLOWLIST_OUT_OF_SCOPE,
  auditCoverage,
  KNOWN_GAPS,
  TOOL_ENDPOINT_REGISTRY,
} from "../src/tools/registry.js";
import { registerStreamTools } from "../src/tools/streams.js";
import { registerWellnessTools } from "../src/tools/wellness.js";

import type { MethodPath } from "../src/tools/registry.js";

async function getRegisteredServerTools(): Promise<string[]> {
  const harness = await createMcpTestHarness((server) => {
    registerWellnessTools(server);
    registerActivityTools(server);
    registerStreamTools(server);
  }, "coverage-audit");

  try {
    const tools = await harness.listTools();
    return tools.map((t) => t.name).sort();
  } finally {
    await harness.close();
  }
}

function routeTemplateToRegex(template: string): RegExp {
  const escaped = template.replace(/[-/\\^$*+?.()|[\]{}]/g, (m) =>
    m === "{" || m === "}" ? m : "\\" + m,
  );
  const regexStr = "^" + escaped.replace(/\{[^}]+\}/g, "[^/]+") + "$";
  return new RegExp(regexStr);
}

describe("OpenAPI Spec vs MCP Tools Coverage Audit (Fase 1b)", () => {
  const specPath = path.resolve(process.cwd(), "docs/openapi.json");
  const rawSpec = fs.readFileSync(specPath, "utf-8");
  const openApiDoc = JSON.parse(rawSpec) as {
    paths?: Record<string, Record<string, unknown>>;
  };

  it("1. auditCoverage harus LULUS hijau pada spesifikasi resmi Garmin dan registry tool", async () => {
    const serverTools = await getRegisteredServerTools();
    const result = auditCoverage(
      openApiDoc,
      TOOL_ENDPOINT_REGISTRY,
      ALLOWLIST_OUT_OF_SCOPE,
      KNOWN_GAPS,
      serverTools,
    );

    expect(result.serverToolsMissingFromRegistry).toEqual([]);
    expect(result.registryEndpointsMissingFromSpec).toEqual([]);
    expect(result.unhandledSpecEndpoints).toEqual([]);
    expect(result.ratchetAllowlistViolations).toEqual([]);
    expect(result.ratchetKnownGapsViolations).toEqual([]);
    expect(result.invalidReasonViolations).toEqual([]);
    expect(result.valid).toBe(true);

    expect(result.summary.coveredEndpointsCount).toBe(21);
    expect(result.summary.allowlistCount).toBe(2);
    expect(result.summary.knownGapsCount).toBe(3);
    expect(result.summary.totalSpecEndpointsCount).toBe(26);
  });

  describe("2. Tes Permanen Fungsi Murni auditCoverage (Negative In-Memory Specs)", () => {
    it("harus GAGAL jika ada endpoint baru di spec yang belum ditangani (unhandled)", () => {
      const fakeSpec = {
        ...openApiDoc,
        paths: {
          ...openApiDoc.paths,
          "/unknown-service/new/feature": {
            get: { description: "Endpoint baru yang belum punya tool" },
          },
        },
      };

      const result = auditCoverage(
        fakeSpec,
        TOOL_ENDPOINT_REGISTRY,
        ALLOWLIST_OUT_OF_SCOPE,
        KNOWN_GAPS,
      );

      expect(result.valid).toBe(false);
      expect(result.unhandledSpecEndpoints).toContain("GET /unknown-service/new/feature");
    });

    it("harus GAGAL jika ada entri ratchet KNOWN_GAPS yang sudah memiliki tool aktif", () => {
      const fakeRegistryWithEarlyTool = {
        ...TOOL_ENDPOINT_REGISTRY,
        garmin_get_food_logs_early: [
          `GET ${GARMIN_ENDPOINTS.FOOD_LOGS}` as MethodPath,
        ],
      };

      const result = auditCoverage(
        openApiDoc,
        fakeRegistryWithEarlyTool,
        ALLOWLIST_OUT_OF_SCOPE,
        KNOWN_GAPS,
      );

      expect(result.valid).toBe(false);
      expect(result.ratchetKnownGapsViolations).toContain(
        `GET ${GARMIN_ENDPOINTS.FOOD_LOGS} (sudah memiliki tool aktif)`,
      );
    });

    it("harus GAGAL jika entri allowlist atau known gaps dihapus dari spec", () => {
      const emptySpec = { paths: {} };

      const result = auditCoverage(
        emptySpec,
        TOOL_ENDPOINT_REGISTRY,
        ALLOWLIST_OUT_OF_SCOPE,
        KNOWN_GAPS,
      );

      expect(result.valid).toBe(false);
      expect(result.ratchetAllowlistViolations.length).toBeGreaterThan(0);
      expect(result.ratchetKnownGapsViolations.length).toBeGreaterThan(0);
    });

    it("harus GAGAL jika alasan allowlist atau known gaps tidak memadai (< 10 karakter)", () => {
      const invalidAllowlist = {
        ...ALLOWLIST_OUT_OF_SCOPE,
        ["GET /periodichealth-service/menstrualcycle/summary/{calendarDate}" as MethodPath]:
          "pendek",
      };

      const result = auditCoverage(
        openApiDoc,
        TOOL_ENDPOINT_REGISTRY,
        invalidAllowlist,
        KNOWN_GAPS,
      );

      expect(result.valid).toBe(false);
      expect(result.invalidReasonViolations.length).toBeGreaterThan(0);
    });
  });

  describe("3. Verifikasi Runtime Pemanggilan HTTP Tool vs Registry", () => {
    const TOOL_RUNTIME_CASES: Record<string, Record<string, unknown>> = {
      garmin_get_daily_wellness_snapshot: { date: "2026-10-25" },
      garmin_get_sleep_details: { date: "2026-10-25" },
      garmin_get_body_battery: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_hrv_data: { date: "2026-10-25" },
      garmin_get_daily_summary: { date: "2026-10-25" },
      garmin_get_heart_rate_zones: {},
      garmin_get_fitness_age: { date: "2026-10-25" },
      garmin_get_user_profile: {},
      garmin_get_daily_heart_rate_intraday: { date: "2026-10-25" },
      garmin_get_spo2_data: { date: "2026-10-25" },
      garmin_get_sleep_summaries_range: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_hrv_range: { fromDate: "2026-10-25", toDate: "2026-10-25" },
      garmin_get_stress_range: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_weight_data: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_search_activities: {
        activityType: "running",
        activitySubType: "trail_running",
        eventType: "race",
        favorite: 1,
        excludedActivitySubType: ["treadmill_running", "track_running"],
        requiredField: ["avgPower"],
        minDistanceKm: 10.5,
        maxDistanceKm: 21.1,
        minDurationMinutes: 45,
        maxDurationMinutes: 120,
        minElevationGainM: 150,
        maxElevationGainM: 600,
      },
      garmin_get_activity_details: { activityId: 12345, decouplingMethod: "streams" },
      garmin_get_activity_workouts: { activityId: 12345 },
      garmin_compare_activities: { activityIdA: 12345, activityIdB: 67890 },
      garmin_get_personal_records: { limit: 10 },
      garmin_get_activity_streams: { activityId: 12345, sampling: "5s" },
      garmin_get_steps_range: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_hydration_range: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_daily_summaries_range: { startDate: "2026-10-25", endDate: "2026-10-25" },
      garmin_get_wellness_activities_range: { fromDate: "2026-10-25", untilDate: "2026-10-25" },
      garmin_analyze_activity_window: {
        activityId: 12345,
        startOffsetSeconds: 0,
        durationSeconds: 60,
        segments: 3,
      },
    };

    it("seluruh 25 tool saat dieksekusi harus memanggil persis endpoint yang tercatat di TOOL_ENDPOINT_REGISTRY", async () => {
      const recordedCalls: Array<{
        method: string;
        pathname: string;
        searchParams: URLSearchParams;
      }> = [];

      const mockFetch = async (url: string | URL | Request, opts?: RequestInit) => {
        const parsed = new URL(url.toString());
        recordedCalls.push({
          method: opts?.method ?? "GET",
          pathname: parsed.pathname,
          searchParams: parsed.searchParams,
        });

        if (parsed.pathname.includes("/files/activity/")) {
          return new Response(new ArrayBuffer(10), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        }

        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const client = new GarminHttpClient({
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: {
          getAccessToken: async () => "dummy_mock_token_for_runtime_test",
          invalidateToken: () => {},
        } as unknown as GarminHttpClient["authManager"],
      });

      const harness = await createMcpTestHarness((server) => {
        registerWellnessTools(server, client);
        registerActivityTools(server, client);
        registerStreamTools(server, client);
      }, "runtime-audit");

      try {
        const listed = await harness.listTools();
        expect(Object.keys(TOOL_RUNTIME_CASES).sort()).toEqual(
          listed.map((t) => t.name).sort(),
        );

        for (const [toolName, args] of Object.entries(TOOL_RUNTIME_CASES)) {
          recordedCalls.length = 0;
          await harness.callTool(toolName, args);

          const expectedMethodPaths = TOOL_ENDPOINT_REGISTRY[toolName];
          expect(
            expectedMethodPaths,
            `Tool ${toolName} tidak memiliki entri di TOOL_ENDPOINT_REGISTRY!`,
          ).toBeDefined();

          const matchedExpectedTemplates = new Set<string>();

          for (const call of recordedCalls) {
            for (const expectedTemplate of expectedMethodPaths) {
              const [method, routeTpl] = expectedTemplate.split(" ");
              const regex = routeTemplateToRegex(routeTpl);
              if (call.method === method && regex.test(call.pathname)) {
                matchedExpectedTemplates.add(expectedTemplate);
              }
            }
          }

          expect(
            Array.from(matchedExpectedTemplates).sort(),
            `Ketidakcocokan runtime untuk tool "${toolName}": Panggilan HTTP [${recordedCalls
              .map((c) => `${c.method} ${c.pathname}`)
              .join(", ")}] tidak cocok dengan ekspektasi registry [${expectedMethodPaths.join(
              ", ",
            )}]`,
          ).toEqual([...expectedMethodPaths].sort());

          for (const call of recordedCalls) {
            const matchesAnyExpected = expectedMethodPaths.some((expectedTemplate) => {
              const [method, routeTpl] = expectedTemplate.split(" ");
              const regex = routeTemplateToRegex(routeTpl);
              return call.method === method && regex.test(call.pathname);
            });
            expect(
              matchesAnyExpected,
              `Panggilan HTTP tak terdaftar untuk tool "${toolName}": ${call.method} ${call.pathname} tidak ada di registry!`,
            ).toBe(true);
          }

          if (toolName === "garmin_search_activities") {
            const call = recordedCalls[0];
            expect(call.searchParams.get("activityType")).toBe("running");
            expect(call.searchParams.get("activitySubType")).toBe("trail_running");
            expect(call.searchParams.get("eventType")).toBe("race");
            expect(call.searchParams.get("favorite")).toBe("1");
            expect(call.searchParams.getAll("excludedActivitySubType")).toEqual([
              "treadmill_running",
              "track_running",
            ]);
            expect(call.searchParams.getAll("requiredField")).toEqual(["avgPower"]);
            expect(call.searchParams.get("minDistance")).toBe("10500");
            expect(call.searchParams.get("maxDistance")).toBe("21100");
            expect(call.searchParams.get("minDuration")).toBe("2700");
            expect(call.searchParams.get("maxDuration")).toBe("7200");
            expect(call.searchParams.get("minElevation")).toBe("150");
            expect(call.searchParams.get("maxElevation")).toBe("600");
          }
        }
      } finally {
        await harness.close();
      }
    });

    it("garmin_get_activity_details mode default (splits) hanya memanggil ACTIVITY_DETAILS dan tidak memanggil unduh FIT", async () => {
      const recordedCalls: string[] = [];
      const mockFetch = async (url: string | URL | Request) => {
        const parsed = new URL(url.toString());
        recordedCalls.push(parsed.pathname);
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      };

      const client = new GarminHttpClient({
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: {
          getAccessToken: async () => "dummy_token",
          invalidateToken: () => {},
        } as unknown as GarminHttpClient["authManager"],
      });

      const harness = await createMcpTestHarness(
        (server) => registerActivityTools(server, client),
        "default-test",
      );

      try {
        await harness.callTool("garmin_get_activity_details", { activityId: 99999 });

        expect(recordedCalls).toHaveLength(1);
        expect(recordedCalls[0]).toBe("/activity-service/activity/99999");
        expect(recordedCalls.some((p) => p.includes("/files/activity/"))).toBe(false);
      } finally {
        await harness.close();
      }
    });
  });
});
