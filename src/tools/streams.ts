/**
 * Modul tool MCP untuk mengunduh file biner .FIT dan mengekstrak telemetri per-detik.
 * Mendukung adaptive downsampling (1s, 5s, 10s, split) untuk efisiensi context window LLM.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import { downsampleTelemetry } from "../fit/downsampler.js";
import { loadFitTelemetry } from "./fit-helper.js";
import { createActivityIdSchema } from "./schemas.js";
import { errorResult, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { TelemetryStreamResult } from "../types/biometrics.js";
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
      const fitLoad = await loadFitTelemetry(client, activityId, {
        fallbackDurationSeconds: 300,
      });
      if ("error" in fitLoad) {
        return errorResult(fitLoad.error);
      }

      const { summary, records } = downsampleTelemetry(fitLoad.records, sampling, {
        vo2MaxExact: fitLoad.vo2MaxExact,
        vo2MaxDisplay: fitLoad.vo2MaxDisplay,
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
