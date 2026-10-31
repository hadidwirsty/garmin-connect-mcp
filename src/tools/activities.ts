/**
 * Modul tool MCP untuk aktivitas olahraga, analisis lari, komparasi head-to-head, dan rekor pribadi Garmin Connect.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import {
  calculateAerobicDecoupling,
  compareActivities,
  extractActivitySplits,
  findPersonalRecords,
} from "../fit/analytics.js";
import { errorResult, isApiError, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { ActivityRawInput } from "../fit/analytics.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerActivityTools(server: McpServer, clientInstance?: GarminHttpClient): void {
  const client = clientInstance ?? defaultGarminClient;

  // 1. Tool Cari Aktivitas
  server.registerTool(
    "garmin_search_activities",
    {
      title: "Search Garmin Activities",
      description:
        "Cari riwayat aktivitas Garmin Connect dengan filter tipe olahraga (contoh: 'running'), subtipe aktivitas (contoh: 'trail_running'), rentang tanggal, arah pengurutan, kata kunci pencarian, dan batas paginasi.",
      inputSchema: {
        activityType: z
          .string()
          .optional()
          .default("running")
          .describe("Tipe aktivitas utama (contoh: 'running', 'cycling'). Default: 'running'."),
        activitySubType: z
          .string()
          .optional()
          .describe(
            "Subtipe aktivitas anak (contoh: 'trail_running', 'track_running', 'road_cycling', 'open_water_swimming').",
          ),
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
        sortOrder: z
          .enum(["asc", "desc"])
          .optional()
          .default("desc")
          .describe("Arah pengurutan: 'asc' untuk terlama atau 'desc' untuk terbaru. Default: 'desc'."),
        sortBy: z
          .string()
          .optional()
          .describe("Bidang pengurutan aktivitas (contoh: 'startLocal', 'distance', 'duration'). Default: 'startLocal'."),
        search: z
          .string()
          .optional()
          .describe("Pencarian teks bebas pada nama atau deskripsi aktivitas."),
        excludeChildren: z
          .boolean()
          .optional()
          .default(true)
          .describe("Keluarkan aktivitas anak seperti leg individu dari aktivitas multisport. Default: true."),
      },
    },
    async ({
      activityType,
      activitySubType,
      startDate,
      endDate,
      limit,
      start,
      sortOrder,
      sortBy,
      search,
      excludeChildren,
    }) => {
      const res = await client.searchActivities({
        activityType,
        activitySubType,
        startDate,
        endDate,
        limit,
        start,
        sortOrder,
        sortBy,
        search,
        excludeChildren,
      });

      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 2. Tool Detail Aktivitas (Diperkaya dengan Cardiac Drift / Aerobic Decoupling)
  server.registerTool(
    "garmin_get_activity_details",
    {
      title: "Get Activity Details",
      description:
        "Ambil detail ringkasan aktivitas spesifik: splits summary per kilometer, elevasi, average pace, cadence, heart rate, serta analisis Cardiac Drift / Aerobic Decoupling (Pw:HR / Speed:HR).",
      inputSchema: {
        activityId: z.number().int().positive().describe("Garmin Activity ID unik."),
      },
    },
    async ({ activityId }) => {
      const res = await client.getActivityDetails(activityId);
      if (isApiError(res)) return errorResult(res.message);

      const data = (res.data ?? {}) as unknown as Record<string, unknown>;
      const splitsInput = extractActivitySplits(data);

      if (splitsInput.length >= 2) {
        const decoupling = calculateAerobicDecoupling(splitsInput);
        if (decoupling.decouplingPct !== undefined) {
          data["aerobicDecoupling"] = decoupling;
        }
      }

      return successResult(data);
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

  // 4. Tool Komparasi Dua Sesi Lari Head-to-Head (Ricelo Feature)
  server.registerTool(
    "garmin_compare_activities",
    {
      title: "Compare Two Running Activities",
      description:
        "Bandingkan dua sesi aktivitas lari secara head-to-head (pace delta, heart rate delta, cadence delta, elevation gain, efficiency factor EF, dan penilaian progres latihan).",
      inputSchema: {
        activityIdA: z
          .number()
          .int()
          .positive()
          .describe("Garmin Activity ID sesi referensi / sesi sebelumnya (Aktivitas A)."),
        activityIdB: z
          .number()
          .int()
          .positive()
          .describe("Garmin Activity ID sesi terbaru / sesi pembanding (Aktivitas B)."),
      },
    },
    async ({ activityIdA, activityIdB }) => {
      const [resA, resB] = await Promise.all([
        client.getActivityDetails(activityIdA),
        client.getActivityDetails(activityIdB),
      ]);

      if (isApiError(resA)) {
        return errorResult(`Gagal mengambil detail Aktivitas A #${activityIdA}: ${resA.message}`);
      }
      if (isApiError(resB)) {
        return errorResult(`Gagal mengambil detail Aktivitas B #${activityIdB}: ${resB.message}`);
      }

      // Gabungkan top-level properties dengan summaryDTO jika ada secara type-safe
      const rawA = (resA.data ?? {}) as unknown as Record<string, unknown>;
      const summaryA = (rawA["summaryDTO"] ?? {}) as Record<string, unknown>;
      const actA: ActivityRawInput = { ...rawA, ...summaryA };

      const rawB = (resB.data ?? {}) as unknown as Record<string, unknown>;
      const summaryB = (rawB["summaryDTO"] ?? {}) as Record<string, unknown>;
      const actB: ActivityRawInput = { ...rawB, ...summaryB };

      const comparison = compareActivities(actA, actB);
      return successResult(comparison);
    },
  );

  // 5. Tool Rekor Pribadi / Upaya Terbaik (Ricelo Feature)
  server.registerTool(
    "garmin_get_personal_records",
    {
      title: "Get Personal Records & Best Efforts",
      description:
        "Pindai riwayat aktivitas lari Garmin dan ekstrak pencapaian terbaik (Personal Records / Best Efforts) untuk jarak 1K, 5K, 10K, Half Marathon, Marathon, dan Longest Run.",
      inputSchema: {
        limit: z
          .number()
          .int()
          .positive()
          .max(100)
          .optional()
          .default(50)
          .describe("Jumlah aktivitas lari terbaru yang dianalisis untuk mencari rekor terbaik. Default: 50."),
      },
    },
    async ({ limit = 50 }) => {
      const res = await client.searchActivities({
        activityType: "running",
        limit,
      });

      if (isApiError(res)) {
        return errorResult(`Gagal mengambil daftar aktivitas untuk mencari rekor: ${res.message}`);
      }

      const activities = (Array.isArray(res.data) ? res.data : []) as unknown as ActivityRawInput[];
      const records = findPersonalRecords(activities);
      return successResult({
        totalActivitiesAnalyzed: activities.length,
        records,
      });
    },
  );
}
