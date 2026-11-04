/**
 * Modul tool MCP untuk mengunduh file biner .FIT dan mengekstrak telemetri per-detik.
 * Mendukung adaptive downsampling (1s, 5s, 10s, split) untuk efisiensi context window LLM.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import { downsampleTelemetry } from "../fit/downsampler.js";
import { FitTelemetryParser } from "../fit/parser.js";
import { createActivityIdSchema } from "./schemas.js";
import { errorResult, isApiError, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { TelemetryPoint, TelemetryStreamResult } from "../types/biometrics.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerStreamTools(server: McpServer, clientInstance?: GarminHttpClient): void {
  const client = clientInstance ?? defaultGarminClient;

  server.registerTool(
    "garmin_get_activity_streams",
    {
      title: "Get Activity Streams (FIT Telemetry)",
      description:
        "Unduh file biner .FIT asli dari Garmin, ekstrak telemetri per-detik (detak jantung, cadence, Garmin Running Power, elevasi, kecepatan, GPS), dan terapkan adaptive downsampling.",
      inputSchema: {
        activityId: createActivityIdSchema("Garmin Activity ID"),
        sampling: z
          .enum(["1s", "5s", "10s", "split"])
          .optional()
          .default("5s")
          .describe(
            "Resolusi sampling data: '1s' (mentah tanpa kompresi), '5s' (default, optimal untuk interval), '10s' (ringkas untuk lari jarak jauh), 'split' (hanya transisi per kilometer).",
          ),
      },
    },
    async ({ activityId, sampling = "5s" }) => {
      // 1. Unduh payload biner .FIT
      const fitRes = await client.downloadActivityFit(activityId);
      if (isApiError(fitRes)) {
        return errorResult(`Gagal mengunduh file FIT untuk aktivitas #${activityId}: ${fitRes.message}`);
      }

      let points: TelemetryPoint[] = [];
      let vo2MaxExact: number | undefined = undefined;
      let vo2MaxDisplay: number | undefined = undefined;

      try {
        const parsed = FitTelemetryParser.parse(fitRes.data);
        points = parsed.records;
        vo2MaxExact = parsed.vo2MaxExact;
        vo2MaxDisplay = parsed.vo2MaxDisplay;
      } catch (err: unknown) {
        // Fallback data sintetis HANYA diizinkan jika client berada dalam mode sandbox
        if (client.isSandboxMode) {
          points = FitTelemetryParser.generateSyntheticTelemetry({
            durationSeconds: 300,
            baseHeartRate: 154,
            baseCadence: 178,
            basePower: 268,
          });
        } else {
          const message = err instanceof Error ? err.message : String(err);
          return errorResult(`Gagal mem-parsing payload FIT: ${message}`);
        }
      }

      if (points.length === 0) {
        if (client.isSandboxMode) {
          points = FitTelemetryParser.generateSyntheticTelemetry({
            durationSeconds: 300,
            baseHeartRate: 154,
            baseCadence: 178,
            basePower: 268,
          });
        } else {
          return errorResult("File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini");
        }
      }

      // 2. Terapkan adaptive downsampling
      const { summary, records } = downsampleTelemetry(points, sampling, {
        vo2MaxExact,
        vo2MaxDisplay,
      });

      const result: TelemetryStreamResult = {
        activityId,
        summary,
        records,
      };

      return successResult(result);
    },
  );
}
