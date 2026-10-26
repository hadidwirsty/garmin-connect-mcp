/**
 * Modul tool MCP untuk aktivitas olahraga dan riwayat lari Garmin Connect.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import { errorResult, isApiError, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerActivityTools(server: McpServer, clientInstance?: GarminHttpClient): void {
  const client = clientInstance ?? defaultGarminClient;

  // 1. Tool Cari Aktivitas
  server.registerTool(
    "garmin_search_activities",
    {
      title: "Search Garmin Activities",
      description:
        "Cari riwayat aktivitas Garmin Connect dengan filter tipe olahraga (contoh: 'running'), rentang tanggal, dan batas paginasi.",
      inputSchema: {
        activityType: z
          .string()
          .optional()
          .default("running")
          .describe("Tipe aktivitas utama (contoh: 'running', 'cycling'). Default: 'running'."),
        startDate: z
          .string()
          .optional()
          .describe("Tanggal mulai pencarian (format YYYY-MM-DD)."),
        endDate: z
          .string()
          .optional()
          .describe("Tanggal akhir pencarian (format YYYY-MM-DD)."),
        limit: z
          .number()
          .int()
          .positive()
          .max(100)
          .optional()
          .default(10)
          .describe("Jumlah maksimum aktivitas yang dikembalikan. Default: 10."),
        start: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .default(0)
          .describe("Offset paginasi berbasis nol. Default: 0."),
      },
    },
    async ({ activityType, startDate, endDate, limit, start }) => {
      const res = await client.searchActivities({
        activityType,
        startDate,
        endDate,
        limit,
        start,
      });

      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 2. Tool Detail Aktivitas
  server.registerTool(
    "garmin_get_activity_details",
    {
      title: "Get Activity Details",
      description:
        "Ambil detail ringkasan aktivitas spesifik: splits summary per kilometer, elevasi, average pace, cadence, dan heart rate.",
      inputSchema: {
        activityId: z.number().int().positive().describe("Garmin Activity ID unik."),
      },
    },
    async ({ activityId }) => {
      const res = await client.getActivityDetails(activityId);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 3. Tool Workouts Terkait Aktivitas
  server.registerTool(
    "garmin_get_activity_workouts",
    {
      title: "Get Activity Workouts",
      description:
        "Ambil data struktur latihan terprogram (workout intervals) yang dijalankan selama aktivitas tersebut.",
      inputSchema: {
        activityId: z.number().int().positive().describe("Garmin Activity ID unik."),
      },
    },
    async ({ activityId }) => {
      const res = await client.getActivityWorkouts(activityId);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );
}
