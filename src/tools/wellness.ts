/**
 * Modul tool MCP untuk metrik kesehatan, pemulihan harian, dan zona detak jantung.
 */

import { z } from "zod";

import { defaultGarminClient } from "../client/garmin-client.js";
import { countInclusiveDays } from "../client/range.js";
import {
  calendarDateSchema,
  dateRangeSchemaProps,
  resolveDateRange,
} from "./schemas.js";
import { errorResult, isApiError, successResult } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { DailyWellnessSnapshot } from "../types/biometrics.js";
import type { ApiError, ApiResult } from "../types/mcp.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function registerWellnessTools(server: McpServer, clientInstance?: GarminHttpClient): void {
  const client = clientInstance ?? defaultGarminClient;

  // 1. Tool Komposit Kesiapan Harian (Composite Daily Wellness Snapshot)
  server.registerTool(
    "garmin_get_daily_wellness_snapshot",
    {
      title: "Get Daily Wellness Snapshot",
      description:
        "Ambil rangkuman komposit kesiapan fisik dan pemulihan harian (Body Battery, Sleep Stages & Score, Overnight HRV, Daily Stress, dan Resting HR) untuk 1 tanggal kalender. Konvensi tanggal Garmin: calendarDate mengacu pada tanggal bangun/pagi hari (terbukti dari data nyata di mana sesi tidur malam dikaitkan dengan tanggal bangun pagi berikutnya).",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (format YYYY-MM-DD), contoh: 2026-10-25."),
      },
    },
    async ({ date }) => {
      try {
        const [summaryRes, bbRes, sleepRes, hrvRes] = await Promise.all([
          client.getDailySummary(date),
          client.getBodyBattery(date, date, 4),
          client.getSleep(date),
          client.getHrv(date),
        ]);

        const sourceResults: Array<{ source: string; res: ApiResult<unknown> }> = [
          { source: "summary", res: summaryRes },
          { source: "bodyBattery", res: bbRes },
          { source: "sleep", res: sleepRes },
          { source: "hrv", res: hrvRes },
        ];
        const failedSources = sourceResults
          .filter((entry): entry is { source: string; res: ApiError } => isApiError(entry.res))
          .map((entry) => ({
            source: entry.source,
            errorCode: entry.res.errorCode,
            message: entry.res.message,
          }));

        if (failedSources.length === sourceResults.length) {
          const priorityError =
            failedSources.find(
              (f) =>
                f.errorCode === "AUTH_KEY_REJECTED" ||
                f.errorCode === "AUTH_TOKEN_REJECTED" ||
                f.errorCode === "RATE_LIMITED",
            ) ?? failedSources[0];
          const details = failedSources.map((f) => `${f.source}: ${f.message}`).join(" | ");
          return errorResult(
            `Seluruh sumber snapshot wellness gagal diambil (${priorityError.message}). Detail: ${details}`,
          );
        }

        const summaryData = isApiError(summaryRes) ? undefined : summaryRes.data;
        const bbData = isApiError(bbRes) ? undefined : bbRes.data?.[0];
        const sleepData = isApiError(sleepRes) ? undefined : sleepRes.data?.dailySleepDTO;
        const hrvData = isApiError(hrvRes) ? undefined : hrvRes.data?.hrvSummary;

        const bbValues = (bbData?.bodyBatteryValuesArray ?? [])
          .map((v) => v?.[1])
          .filter((val): val is number => typeof val === "number" && Number.isFinite(val));

        const snapshot: DailyWellnessSnapshot = {
          calendarDate: date,
          restingHeartRate:
            summaryData?.restingHeartRate ??
            (isApiError(sleepRes) ? undefined : sleepRes.data?.restingHeartRate),
          bodyBattery: {
            charged: bbData?.charged ?? 0,
            drained: bbData?.drained ?? 0,
            highest: bbValues.length > 0 ? Math.max(...bbValues) : 0,
            lowest: bbValues.length > 0 ? Math.min(...bbValues) : 0,
            latest: bbValues.length > 0 ? bbValues[bbValues.length - 1] : undefined,
          },
          sleep: {
            score: sleepData?.sleepScores?.overall?.value,
            qualifier: sleepData?.sleepScores?.overall?.qualifierKey,
            durationSeconds: sleepData?.sleepTimeSeconds ?? 0,
            stages: {
              deepSeconds: sleepData?.deepSleepSeconds ?? 0,
              lightSeconds: sleepData?.lightSleepSeconds ?? 0,
              remSeconds: sleepData?.remSleepSeconds ?? 0,
              awakeSeconds: sleepData?.awakeSleepSeconds ?? 0,
              unmeasurableSeconds: sleepData?.unmeasurableSleepSeconds ?? 0,
            },
            sleepNeedMinutes: sleepData?.sleepNeed?.actual,
          },
          hrv: {
            status: (hrvData?.status as string) ?? "NONE",
            nightlyAverage: hrvData?.lastNightAvg,
            lastNight5MinHigh: hrvData?.lastNight5MinHigh,
            weeklyAverage: hrvData?.weeklyAvg,
            baseline: hrvData?.baseline
              ? {
                  low: hrvData.baseline.lowBalanced ?? hrvData.baseline.balancedLow,
                  high: hrvData.baseline.highBalanced ?? hrvData.baseline.balancedUpper,
                }
              : undefined,
            feedback: hrvData?.feedbackPhrase,
          },
          stress: {
            dailyAverage: summaryData?.averageStressLevel,
            maxStressLevel: summaryData?.maxStressLevel,
            restDurationSeconds: summaryData?.restStressDurationInSeconds,
            lowDurationSeconds: summaryData?.lowStressDurationInSeconds,
            mediumDurationSeconds: summaryData?.mediumStressDurationInSeconds,
            highDurationSeconds: summaryData?.highStressDurationInSeconds,
          },
          steps: summaryData?.totalSteps ?? 0,
          activeCalories: summaryData?.activeKilocalories,
          totalCalories: summaryData?.totalKilocalories,
          vigorousIntensityMinutes: summaryData?.vigorousIntensityDurationInSeconds
            ? Math.round(summaryData.vigorousIntensityDurationInSeconds / 60)
            : undefined,
          ...(failedSources.length > 0
            ? {
                partialErrors: failedSources.map(({ source, message }) => ({
                  source,
                  message,
                })),
              }
            : {}),
        };

        return successResult(snapshot);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : String(err);
        return errorResult(`Gagal mengompilasi snapshot wellness: ${message}`);
      }
    },
  );

  // 2. Tool Sleep Details
  server.registerTool(
    "garmin_get_sleep_details",
    {
      title: "Get Sleep Details",
      description:
        "Ambil rincian tidur mendalam Garmin Firstbeat: tahapan tidur (Deep, Light, REM, Awake), skor tidur, waktu tidur, dan sleep need. Konvensi tanggal: calendarDate mengacu pada tanggal bangun/pagi hari (terbukti dari data nyata: tidur yang dimulai malam hari dikaitkan dengan tanggal saat bangun tidur).",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (format YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getSleep(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 3. Tool Body Battery
  server.registerTool(
    "garmin_get_body_battery",
    {
      title: "Get Body Battery",
      description:
        "Ambil laporan fluktuasi tingkat energi Body Battery (pengisian, pengurasan, dan pembacaan intraday berkala). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias).",
      inputSchema: {
        ...dateRangeSchemaProps,
        chunks: z
          .number()
          .int()
          .positive()
          .max(96)
          .optional()
          .describe("Jumlah chunk pembagian waktu harian (maksimal 96)."),
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getBodyBattery(resolved.start, resolved.end, args.chunks);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 4. Tool Overnight HRV
  server.registerTool(
    "garmin_get_hrv_data",
    {
      title: "Get HRV Data",
      description:
        "Ambil status Heart Rate Variability (HRV) semalam, nilai rata-rata rMSSD, garis dasar (baseline 7-hari), dan status keseimbangan untuk 1 tanggal kalender. Konvensi tanggal: calendarDate mengacu pada pagi hari saat bangun tidur (terbukti dari data nyata: rekaman HRV semalam dikaitkan dengan tanggal bangun pagi).",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getHrv(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 5. Tool Daily Summary
  server.registerTool(
    "garmin_get_daily_summary",
    {
      title: "Get Daily Summary",
      description:
        "Ambil ringkasan aktivitas harian dasar: langkah kaki, kalori aktif, resting heart rate, durasi stres, dan intensitas waktu.",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getDailySummary(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 6. Tool Heart Rate Zones
  server.registerTool(
    "garmin_get_heart_rate_zones",
    {
      title: "Get Heart Rate Zones",
      description:
        "Ambil ambang batas zona detak jantung (Zone 1 s.d. Zone 5) dari profil biometrik jam Garmin.",
      inputSchema: {},
    },
    async () => {
      const res = await client.getHeartRateZones();
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 7. Tool Fitness Age
  server.registerTool(
    "garmin_get_fitness_age",
    {
      title: "Get Fitness Age",
      description:
        "Ambil evaluasi Fitness Age (usia kebugaran biologis vs kronologis, komponen BMI, dan resting HR).",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (format YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getFitnessAge(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 8. Tool User Profile Settings
  server.registerTool(
    "garmin_get_user_profile",
    {
      title: "Get User Profile Settings",
      description:
        "Ambil pengaturan profil pengguna Garmin Connect (display name, sistem pengukuran, locale).",
      inputSchema: {},
    },
    async () => {
      const res = await client.getUserProfile();
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 9. Tool Daily Heart Rate (Intraday Curve)
  server.registerTool(
    "garmin_get_daily_heart_rate_intraday",
    {
      title: "Get Daily Heart Rate Intraday",
      description:
        "Ambil time-series detak jantung sepanjang hari (sampling per menit 24 jam) untuk analisis fluktuasi basal.",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (format YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getDailyHeartRateIntraday(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 10. Tool SpO2 / Pulse Ox Acclimation
  server.registerTool(
    "garmin_get_spo2_data",
    {
      title: "Get SpO2 Data",
      description:
        "Ambil pembacaan saturasi oksigen darah (Pulse Ox / SpO2) harian.",
      inputSchema: {
        date: calendarDateSchema.describe("Tanggal kalender (format YYYY-MM-DD)."),
      },
    },
    async ({ date }) => {
      const res = await client.getSpo2(date);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 11. Tool Sleep Summaries Range
  server.registerTool(
    "garmin_get_sleep_summaries_range",
    {
      title: "Get Sleep Summaries Range",
      description:
        "Ambil ringkasan tidur dalam rentang tanggal tertentu (hingga maksimal 31 hari per request). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Konvensi tanggal: calendarDate mengacu pada tanggal bangun tidur (terbukti dari data nyata).",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getSleepSummariesRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 12. Tool HRV Range
  server.registerTool(
    "garmin_get_hrv_range",
    {
      title: "Get HRV Range",
      description:
        "Ambil riwayat status HRV harian dalam rentang tanggal untuk melihat tren pemulihan mingguan. Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Konvensi tanggal: calendarDate mengacu pada tanggal bangun tidur (terbukti dari data nyata).",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getHrvRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 13. Tool Stress Range
  server.registerTool(
    "garmin_get_stress_range",
    {
      title: "Get Stress Range",
      description:
        "Ambil riwayat level stres harian dalam rentang tanggal (maksimal 28 hari per request). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias).",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getStressRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 14. Tool Weight Data Range
  server.registerTool(
    "garmin_get_weight_data",
    {
      title: "Get Weight Data Range",
      description:
        "Ambil riwayat berat badan harian dan indeks massa tubuh (BMI) dalam rentang tanggal. Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Bila rentang tanggal dipecah menjadi beberapa chunk (multi-chunk), field agregat rata-rata ditandai dengan aggregatesAvailable: false dan catatan penjelas, sedangkan ringkasan harian tetap digabungkan secara lengkap.",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getWeightRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 15. Tool Steps Range (Gap A)
  server.registerTool(
    "garmin_get_steps_range",
    {
      title: "Get Daily Steps Range",
      description:
        "Ambil riwayat data langkah kaki harian: total langkah (steps), total jarak tempuh (totalDistance dalam satuan meter), dan target langkah harian (stepGoal dalam satuan steps) untuk rentang tanggal tertentu (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Batas resmi Garmin OpenAPI adalah 28 hari per request; rentang tanggal yang lebih panjang akan dipecah dan digabungkan secara otomatis.",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getStepsRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 16. Tool Hydration Range (Gap D)
  server.registerTool(
    "garmin_get_hydration_range",
    {
      title: "Get Daily Hydration Range",
      description:
        "Ambil riwayat konsumsi cairan dan hidrasi harian: asupan air (valueInML), target hidrasi (goalInML), cairan hilang lewat keringat (sweatLossInML), dan asupan saat aktivitas (activityIntakeInML) dalam satuan mililiter (mL) untuk rentang tanggal tertentu (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Batas resmi Garmin OpenAPI adalah 31 hari per request; rentang tanggal yang lebih panjang akan dipecah dan digabungkan secara otomatis.",
      inputSchema: {
        ...dateRangeSchemaProps,
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getHydrationRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );

  // 17. Tool Daily Summaries Range V2 (Gap B)
  server.registerTool(
    "garmin_get_daily_summaries_range",
    {
      title: "Get Daily Summaries Range V2",
      description:
        "Ambil ringkasan metrik kesehatan harian pengguna (User Daily Summaries V2) untuk rentang tanggal tertentu (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate (alias). Batas resmi Garmin OpenAPI adalah 365 hari (1 tahun) per request; rentang tanggal yang lebih panjang akan dipecah dan digabungkan secara otomatis. Default mode 'compact' menyajikan field inti dari skema resmi OpenAPI UserDailySummaryV2DTO (tanpa field uuid internal agar hemat token): calendarDate, movement (totalSteps, stepGoal, totalDistanceMeters), calories (totalKilocalories, activeKilocalories, restingKilocalories), heartRate (restingHeartRate, minHeartRate, maxHeartRate), stress (averageStressLevel, maxStressLevel, qualifier), dan bodyBattery (chargedValue, drainedValue, minValue, maxValue). Mode 'full' menyediakan seluruh payload data mentah namun dibatasi maksimal 31 hari per query.",
      inputSchema: {
        ...dateRangeSchemaProps,
        mode: z
          .enum(["compact", "full"])
          .optional()
          .default("compact")
          .describe(
            "Mode respons: 'compact' (default, hemat token untuk rentang hingga 1 tahun) atau 'full' (data mentah lengkap, dibatasi maksimal 31 hari).",
          ),
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const mode = args.mode ?? "compact";

      let days: number;
      try {
        days = countInclusiveDays(resolved.start, resolved.end);
      } catch (err: unknown) {
        return errorResult(err instanceof Error ? err.message : String(err));
      }
      if (mode === "full" && days > 31) {
        return errorResult(
          "Mode 'full' hanya diizinkan untuk rentang maksimal 31 hari. Untuk rentang hingga 1 tahun, gunakan mode default 'compact'.",
        );
      }

      const res = await client.getDailySummariesV2(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);

      const items = res.data?.data ?? [];

      if (mode === "full") {
        return successResult(items);
      }

      // Mode 'compact': Ekstraksi field inti dari skema UserDailySummaryV2DTO
      // Field uuid Garmin sengaja dibuang di mode compact untuk menghemat context window LLM.
      const compactItems = items.map((item) => {
        const steps = item.movement?.steps;
        const calories = item.calories;
        const hr = item.heartRate;
        const stress = item.stress;
        const bb = item.bodyBattery;

        return {
          calendarDate: item.calendarDate,
          movement: {
            totalSteps: steps?.value ?? item.movement?.totalSteps,
            stepGoal: steps?.goal ?? item.movement?.stepGoal,
            totalDistanceMeters: steps?.distanceInMeters ?? item.movement?.totalDistanceMeters,
          },
          calories: {
            totalKilocalories: calories?.burnedTotal ?? calories?.totalKilocalories,
            activeKilocalories: calories?.burnedActive ?? calories?.activeKilocalories,
            restingKilocalories: calories?.burnedResting ?? calories?.bmrKilocalories,
          },
          heartRate: {
            restingHeartRate: hr?.restingValue ?? hr?.restingHeartRate,
            minHeartRate: hr?.minValue ?? hr?.minHeartRate,
            maxHeartRate: hr?.maxValue ?? hr?.maxHeartRate,
          },
          stress: {
            averageStressLevel: stress?.avgLevel ?? stress?.averageStressLevel,
            maxStressLevel: stress?.maxLevel ?? stress?.maxStressLevel,
            qualifier: stress?.qualifier,
          },
          bodyBattery: {
            chargedValue: bb?.chargedValue,
            drainedValue: bb?.drainedValue,
            minValue: bb?.minValue,
            maxValue: bb?.maxValue,
          },
        };
      });

      return successResult(compactItems);
    },
  );

  // 18. Tool Wellness Activities Range (Gap C)
  server.registerTool(
    "garmin_get_wellness_activities_range",
    {
      title: "Get Wellness Activities Range",
      description:
        "Ambil riwayat ringkasan aktivitas kebugaran dan relaksasi harian (Wellness Activities seperti jalan santai, latihan pernapasan/breathwork, pilates, yoga, dsb.) dalam rentang tanggal inklusif (format YYYY-MM-DD). Wajib menyertakan tepat satu pasang rentang tanggal: startDate/endDate (nama utama) atau fromDate/toDate/untilDate (alias). Menggunakan strategi adaptif penuh tanpa pra-pemecahan, dan secara otomatis membelah dua rentang bila server merespons kode 400.",
      inputSchema: {
        ...dateRangeSchemaProps,
        untilDate: calendarDateSchema
          .optional()
          .describe("Alias alternatif untuk endDate/toDate (format YYYY-MM-DD)."),
      },
    },
    async (args) => {
      const resolved = resolveDateRange(args);
      if ("error" in resolved) return errorResult(resolved.error);
      const res = await client.getWellnessActivitiesRange(resolved.start, resolved.end);
      if (isApiError(res)) return errorResult(res.message);
      return successResult(res.data);
    },
  );
}
