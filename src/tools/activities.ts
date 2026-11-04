/**
 * Modul tool MCP untuk aktivitas olahraga, analisis lari, komparasi head-to-head, dan rekor pribadi Garmin Connect.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import {
  analyzeActivityWindow,
  calculateAerobicDecoupling,
  calculateAerobicDecouplingFromSplits,
  calculateAerobicDecouplingFromStream,
  compareActivities,
  extractActivitySplits,
  findPersonalRecords,
} from "../fit/analytics.js";
import { FitTelemetryParser } from "../fit/parser.js";
import { createActivityIdSchema } from "./schemas.js";
import { errorResult, isApiError, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { ActivityRawInput } from "../fit/analytics.js";
import type { AerobicDecouplingResult, TelemetryPoint } from "../types/biometrics.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerActivityTools(server: McpServer, clientInstance?: GarminHttpClient): void {
  const client = clientInstance ?? defaultGarminClient;

  // 1. Tool Cari Aktivitas
  server.registerTool(
    "garmin_search_activities",
    {
      title: "Search Garmin Activities",
      description:
        "Cari riwayat aktivitas Garmin Connect dengan filter tipe olahraga induk (contoh: 'running'), subtipe anak (contoh: 'trail_running'), jenis acara (contoh: 'race', 'training'), status favorit, pengecualian subtipe, field wajib, rentang jarak (km), durasi (menit), elevasi (meter), rentang tanggal, arah pengurutan, kata kunci pencarian, dan batas paginasi. Perhatian: activityType harus tipe induk, bukan subtipe.",
      inputSchema: {
        activityType: z
          .string()
          .optional()
          .default("running")
          .describe(
            "Tipe aktivitas utama/induk (contoh: 'running', 'cycling', 'swimming'). Wajib merupakan tipe induk, bukan subtipe. Default: 'running'.",
          ),
        activitySubType: z
          .string()
          .optional()
          .describe(
            "Subtipe aktivitas anak (contoh: 'trail_running', 'track_running', 'road_cycling', 'open_water_swimming'). Boleh diisi tanpa activityType.",
          ),
        eventType: z
          .string()
          .optional()
          .describe(
            "Klasifikasi acara Garmin (contoh nilai: 'race', 'training', 'recreation', 'fitness', 'specialEvent', 'uncategorized', dll.). Ditulis sebagai teks bebas, bukan daftar tertutup.",
          ),
        favorite: z
          .union([z.literal(1), z.literal(0), z.literal(-1)])
          .optional()
          .describe(
            "Filter status favorit: 1 untuk hanya aktivitas favorit, 0 untuk non-favorit, dan -1 tanpa filter favorit.",
          ),
        excludedActivitySubType: z
          .array(z.string())
          .optional()
          .describe(
            "Daftar subtipe aktivitas yang ingin dikecualikan (contoh: ['treadmill_running']). Dikirim berulang dalam parameter query.",
          ),
        requiredField: z
          .array(z.string())
          .optional()
          .describe(
            "Daftar nama properti aktivitas yang wajib bernilai tidak null agar aktivitas disertakan. Mengutip skema resmi SummarizedActivityDTO pada OpenAPI spec, contoh properti yang sah: 'avgPower', 'averageHR', 'elevationGain', 'vO2MaxValue', 'trainingStressScore'. Perhatian: Menyebut nama field yang tidak dikenal atau salah ketik dapat menyebabkan server mengembalikan daftar kosong.",
          ),
        minDistanceKm: z
          .number()
          .optional()
          .describe(
            "Jarak tempuh minimum dalam kilometer (km), contoh: 5 untuk minimal 5 km. Dikonversi otomatis ke meter bulat (Math.round).",
          ),
        maxDistanceKm: z
          .number()
          .optional()
          .describe(
            "Jarak tempuh maksimum dalam kilometer (km), contoh: 21.1 untuk maksimal Half Marathon. Dikonversi otomatis ke meter bulat (Math.round).",
          ),
        minDurationMinutes: z
          .number()
          .optional()
          .describe(
            "Durasi waktu bergerak minimum dalam satuan menit, contoh: 30 untuk minimal 30 menit. Dikonversi otomatis ke detik bulat (Math.round).",
          ),
        maxDurationMinutes: z
          .number()
          .optional()
          .describe(
            "Durasi waktu bergerak maksimum dalam satuan menit, contoh: 120 untuk maksimal 2 jam. Dikonversi otomatis ke detik bulat (Math.round).",
          ),
        minElevationGainM: z
          .number()
          .optional()
          .describe(
            "Total kenaikan elevasi (elevation gain) minimum dalam satuan meter (m), contoh: 100.",
          ),
        maxElevationGainM: z
          .number()
          .optional()
          .describe(
            "Total kenaikan elevasi (elevation gain) maksimum dalam satuan meter (m), contoh: 500.",
          ),
        startDate: z
          .string()
          .optional()
          .describe("Tanggal mulai pencarian (format YYYY-MM-DD). Nama parameter utama."),
        endDate: z
          .string()
          .optional()
          .describe("Tanggal akhir pencarian (format YYYY-MM-DD). Nama parameter utama."),
        fromDate: z
          .string()
          .optional()
          .describe("Alias alternatif untuk startDate (format YYYY-MM-DD)."),
        toDate: z
          .string()
          .optional()
          .describe("Alias alternatif untuk endDate (format YYYY-MM-DD)."),
        limit: z
          .number()
          .int()
          .positive()
          .max(100)
          .optional()
          .default(10)
          .describe("Jumlah maksimum aktivitas yang dikembalikan (1-100). Default: 10."),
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
      eventType,
      favorite,
      excludedActivitySubType,
      requiredField,
      minDistanceKm,
      maxDistanceKm,
      minDurationMinutes,
      maxDurationMinutes,
      minElevationGainM,
      maxElevationGainM,
      startDate,
      endDate,
      fromDate,
      toDate,
      limit,
      start,
      sortOrder,
      sortBy,
      search,
      excludeChildren,
    }) => {
      // 1. Validasi nilai negatif ditolak
      if (
        (minDistanceKm !== undefined && minDistanceKm < 0) ||
        (maxDistanceKm !== undefined && maxDistanceKm < 0)
      ) {
        return errorResult("Jarak (minDistanceKm / maxDistanceKm) tidak boleh bernilai negatif.");
      }
      if (
        (minDurationMinutes !== undefined && minDurationMinutes < 0) ||
        (maxDurationMinutes !== undefined && maxDurationMinutes < 0)
      ) {
        return errorResult("Durasi (minDurationMinutes / maxDurationMinutes) tidak boleh bernilai negatif.");
      }
      if (
        (minElevationGainM !== undefined && minElevationGainM < 0) ||
        (maxElevationGainM !== undefined && maxElevationGainM < 0)
      ) {
        return errorResult("Elevasi (minElevationGainM / maxElevationGainM) tidak boleh bernilai negatif.");
      }

      // 2. Validasi min <= max
      if (
        minDistanceKm !== undefined &&
        maxDistanceKm !== undefined &&
        minDistanceKm > maxDistanceKm
      ) {
        return errorResult("minDistanceKm tidak boleh lebih besar dari maxDistanceKm.");
      }
      if (
        minDurationMinutes !== undefined &&
        maxDurationMinutes !== undefined &&
        minDurationMinutes > maxDurationMinutes
      ) {
        return errorResult("minDurationMinutes tidak boleh lebih besar dari maxDurationMinutes.");
      }
      if (
        minElevationGainM !== undefined &&
        maxElevationGainM !== undefined &&
        minElevationGainM > maxElevationGainM
      ) {
        return errorResult("minElevationGainM tidak boleh lebih besar dari maxElevationGainM.");
      }

      // 3. Konversi satuan ke meter dan detik dengan pembulatan Math.round
      const minDistance =
        minDistanceKm !== undefined ? Math.round(minDistanceKm * 1000) : undefined;
      const maxDistance =
        maxDistanceKm !== undefined ? Math.round(maxDistanceKm * 1000) : undefined;
      const minDuration =
        minDurationMinutes !== undefined ? Math.round(minDurationMinutes * 60) : undefined;
      const maxDuration =
        maxDurationMinutes !== undefined ? Math.round(maxDurationMinutes * 60) : undefined;
      const minElevation =
        minElevationGainM !== undefined ? Math.round(minElevationGainM) : undefined;
      const maxElevation =
        maxElevationGainM !== undefined ? Math.round(maxElevationGainM) : undefined;

      const effectiveStartDate = startDate ?? fromDate;
      const effectiveEndDate = endDate ?? toDate;

      const res = await client.searchActivities({
        activityType,
        activitySubType,
        eventType,
        favorite,
        excludedActivitySubType,
        requiredField,
        minDistance,
        maxDistance,
        minDuration,
        maxDuration,
        minElevation,
        maxElevation,
        startDate: effectiveStartDate,
        endDate: effectiveEndDate,
        limit,
        start,
        sortOrder,
        sortBy,
        search,
        excludeChildren,
      });

      if (isApiError(res)) {
        if (res.statusCode === 400 || res.message.includes("400")) {
          return errorResult(
            `Parameter pencarian tidak valid (HTTP 400). Pastikan bahwa activityType merupakan tipe induk (seperti 'running' atau 'cycling'), dan jika activitySubType disertakan, pastikan subtipe tersebut valid dan berada di bawah parent type yang bersangkutan (misal: activitySubType 'trail_running' dengan activityType 'running'). Detail server: ${res.message}`,
          );
        }
        return errorResult(res.message);
      }
      return successResult(res.data);
    },
  );

  // 2. Tool Detail Aktivitas (Diperkaya dengan Cardiac Drift / Aerobic Decoupling)
  server.registerTool(
    "garmin_get_activity_details",
    {
      title: "Get Activity Details",
      description:
        "Ambil detail ringkasan aktivitas spesifik: splits summary per kilometer, elevasi, average pace, cadence, heart rate, serta analisis Cardiac Drift / Aerobic Decoupling (Pw:HR / Speed:HR). Perhatian: mode 'streams' atau 'auto' mengunduh dan mengurai file biner .FIT asli Garmin (membutuhkan request API tambahan).",
      inputSchema: {
        activityId: createActivityIdSchema("Garmin Activity ID"),
        decouplingMethod: z
          .enum(["splits", "streams", "auto"])
          .optional()
          .default("splits")
          .describe(
            "Metode kalkulasi Aerobic Decoupling: 'splits' (default, cepat, menggunakan data split/lap ringkasan tanpa request tambahan), 'streams' (mengunduh payload biner .FIT dan menghitung dari telemetri per-detik, membutuhkan 1 request tambahan), atau 'auto' (mencoba 'streams' lebih dulu, beralih ke 'splits' jika file FIT tidak tersedia atau tidak mencukupi dengan menyertakan fallbackReason).",
          ),
      },
    },
    async ({ activityId, decouplingMethod = "splits" }) => {
      const res = await client.getActivityDetails(activityId);
      if (isApiError(res)) return errorResult(res.message);

      const data = (res.data ?? {}) as unknown as Record<string, unknown>;
      const splitsInput = extractActivitySplits(data);

      let decoupling: AerobicDecouplingResult | undefined;

      if (decouplingMethod === "streams" || decouplingMethod === "auto") {
        try {
          const fitRes = await client.downloadActivityFit(activityId);
          if (!isApiError(fitRes) && fitRes.data && fitRes.data.byteLength >= 14) {
            const parsed = FitTelemetryParser.parse(fitRes.data);
            if (parsed.records && parsed.records.length >= 2) {
              decoupling = calculateAerobicDecouplingFromStream(parsed.records);
            }
          }
        } catch {
          // Fallback jika unduh/parsing FIT gagal
        }

        if (decouplingMethod === "auto" && (!decoupling || decoupling.decouplingPct === undefined)) {
          if (splitsInput.length >= 2) {
            decoupling = calculateAerobicDecouplingFromSplits(splitsInput);
            decoupling.fallbackReason =
              "Stream telemetri FIT tidak tersedia atau tidak mencukupi, beralih ke analisis splits / FIT telemetry stream unavailable, fell back to splits";
          }
        } else if (
          decouplingMethod === "streams" &&
          (!decoupling || decoupling.decouplingPct === undefined)
        ) {
          decoupling = {
            method: "streams",
            reliability: {
              reliable: false,
              reasons: [
                "Gagal mengunduh atau mengurai telemetri FIT stream untuk aktivitas ini / Failed to download or parse FIT stream for this activity",
              ],
            },
          };
        }
      } else {
        // decouplingMethod === "splits" (default)
        if (splitsInput.length >= 2) {
          decoupling = calculateAerobicDecouplingFromSplits(splitsInput);
        }
      }

      if (decoupling) {
        data["aerobicDecoupling"] = decoupling;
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
        activityId: createActivityIdSchema("Garmin Activity ID"),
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
        activityIdA: createActivityIdSchema("Garmin Activity ID A"),
        activityIdB: createActivityIdSchema("Garmin Activity ID B"),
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
        "Pindai riwayat aktivitas lari Garmin dan ekstrak pencapaian terbaik (Personal Records / Best Efforts) untuk jarak 1K, 5K, 10K, Half Marathon, Marathon, dan Longest Run. Penjelasan algoritma & batasan: Rekor dihitung dari ringkasan keseluruhan aktivitas (top-level activity summary) yang jarak totalnya berada dalam rentang toleransi kategori perlombaan (contoh: 5K mencakup aktivitas 4.600m - 5.500m), lalu memilih aktivitas dengan durasi tercepat. Batasan: Tool TIDAK melakukan rolling-window interval per-detik di dalam suatu sesi (misal: split 5K tercepat di tengah-tengah lari 15K tidak akan terdeteksi sebagai rekor 5K). Secara otomatis menelusuri paginasi API hingga seluruh riwayat lari selesai atau mencapai batas maksimum yang ditentukan (default: 1000 aktivitas).",
      inputSchema: {
        maxActivities: z
          .number()
          .int()
          .positive()
          .max(2000)
          .optional()
          .default(1000)
          .describe(
            "Batas atas total aktivitas lari yang dipindai melalui penelusuran paginasi (1-2000). Default: 1000.",
          ),
        limit: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "(Opsional / kompatibilitas mundur) Batasan jumlah aktivitas lari yang dianalisis. Bila disertakan, nilainya membatasi jumlah aktivitas yang diambil.",
          ),
      },
    },
    async ({ maxActivities = 1000, limit }) => {
      const maxToFetch = limit !== undefined ? Math.min(limit, maxActivities) : maxActivities;
      const PAGE_SIZE = 99; // Batas default maksimal per page Garmin OpenAPI spec
      let currentStart = 0;
      const allActivities: ActivityRawInput[] = [];
      let reachedEnd = false;

      while (allActivities.length < maxToFetch) {
        const fetchLimit = Math.min(PAGE_SIZE, maxToFetch - allActivities.length);
        const res = await client.searchActivities({
          activityType: "running",
          start: currentStart,
          limit: fetchLimit,
        });

        if (isApiError(res)) {
          return errorResult(`Gagal mengambil daftar aktivitas untuk mencari rekor: ${res.message}`);
        }

        const batch = (Array.isArray(res.data) ? res.data : []) as unknown as ActivityRawInput[];
        if (batch.length === 0) {
          reachedEnd = true;
          break;
        }

        allActivities.push(...batch);
        currentStart += batch.length;

        // Jika batch yang dikembalikan server lebih kecil dari yang diminta, berarti riwayat habis
        if (batch.length < fetchLimit) {
          reachedEnd = true;
          break;
        }
      }

      const truncated = !reachedEnd && allActivities.length >= maxToFetch;
      const records = findPersonalRecords(allActivities);
      return successResult({
        totalActivitiesAnalyzed: allActivities.length,
        truncated,
        records,
      });
    },
  );

  // 6. Tool Analisis Jendela Waktu Aktivitas (Window Analysis / Balke Test)
  server.registerTool(
    "garmin_analyze_activity_window",
    {
      title: "Analyze Activity Window",
      description:
        "Analisis jendela waktu spesifik dalam suatu aktivitas olahraga (misal untuk Balke test 12 menit, interval lari tertentu, atau segment pacing) berbasis stream telemetri FIT per-detik. Output dihitung secara deterministik di server (bukan oleh LLM): jarak jendela (interpolasi linear), durasi, pace rata-rata, HR rata-rata (terbobot waktu) dan maksimum, kadens rata-rata, distribusi waktu per zona HR terbobot waktu (termasuk bucket 'Di bawah Z1', invarian total detik == durasi jendela) dicocokkan ke profil HR (RUNNING dengan fallback ke DEFAULT/custom), serta statistik per sub-segmen. startOffsetSeconds dihitung relatif terhadap elapsed time awal aktivitas (t=0); jeda rekaman (gap > 15s) dialokasikan ke bucket di bawah Z1 dan membatasi dt pendekatan. Jendela yang melewati akhir aktivitas akan ditolak dengan error eksplisit.",
      inputSchema: {
        activityId: createActivityIdSchema("Garmin Activity ID"),
        startOffsetSeconds: z.coerce
          .number({ message: "startOffsetSeconds harus berupa angka numerik" })
          .int("startOffsetSeconds harus berupa bilangan bulat")
          .nonnegative("startOffsetSeconds tidak boleh negatif")
          .describe(
            "Waktu mulai jendela analisis dalam detik relatif terhadap timestamp rekaman awal aktivitas (elapsed time t=0). Contoh: 300 untuk menit ke-5.",
          ),
        durationSeconds: z.coerce
          .number({ message: "durationSeconds harus berupa angka numerik" })
          .int("durationSeconds harus berupa bilangan bulat")
          .positive("durationSeconds harus bernilai positif")
          .describe(
            "Durasi jendela analisis dalam detik (contoh: 720 untuk 12 menit Balke test). Akhir jendela (startOffsetSeconds + durationSeconds) tidak boleh melampaui akhir durasi aktivitas.",
          ),
        segments: z.coerce
          .number()
          .int("segments harus berupa bilangan bulat")
          .positive("segments harus bernilai positif")
          .optional()
          .default(3)
          .describe(
            "Jumlah sub-segmen pemotongan sama rata di dalam jendela untuk melihat tren pacing/fisiologis (default: 3).",
          ),
      },
    },
    async ({ activityId, startOffsetSeconds, durationSeconds, segments = 3 }) => {
      const [fitRes, zonesRes] = await Promise.all([
        client.downloadActivityFit(activityId),
        client.getHeartRateZones(),
      ]);

      if (isApiError(fitRes)) {
        return errorResult(
          `Gagal mengunduh file FIT untuk aktivitas #${activityId}: ${fitRes.message}`,
        );
      }

      let points: TelemetryPoint[] = [];

      try {
        const parsed = FitTelemetryParser.parse(fitRes.data);
        points = parsed.records;
      } catch (err: unknown) {
        if (client.isSandboxMode) {
          points = FitTelemetryParser.generateSyntheticTelemetry({
            durationSeconds: Math.max(300, startOffsetSeconds + durationSeconds + 10),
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
            durationSeconds: Math.max(300, startOffsetSeconds + durationSeconds + 10),
            baseHeartRate: 154,
            baseCadence: 178,
            basePower: 268,
          });
        } else {
          return errorResult("File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini");
        }
      }

      const zonesData = isApiError(zonesRes) ? undefined : zonesRes.data;

      try {
        const analysis = analyzeActivityWindow(points, {
          activityId,
          startOffsetSeconds,
          durationSeconds,
          segments,
          heartRateZones: zonesData,
        });
        return successResult(analysis);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return errorResult(message);
      }
    },
  );
}
