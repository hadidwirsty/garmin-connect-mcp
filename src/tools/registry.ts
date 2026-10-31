/**
 * Registry pemetaan eksplisit Tool MCP ke endpoint OpenAPI resmi Garmin.
 * Menjadi sumber kebenaran tunggal (single source of truth) untuk coverage test.
 */

import { GARMIN_ENDPOINTS } from "../client/endpoints.js";

import type { GarminEndpoint } from "../client/endpoints.js";

export type MethodPath = `GET ${GarminEndpoint}` | `POST ${string}`;

/**
 * Pemetaan eksplisit Tool Name -> Daftar "METHOD path".
 * Diturunkan langsung dari GARMIN_ENDPOINTS yang digunakan oleh GarminHttpClient.
 */
export const TOOL_ENDPOINT_REGISTRY: Record<string, MethodPath[]> = {
  // 1. Tool Komposit Kesiapan Harian (memanggil 4 endpoint)
  garmin_get_daily_wellness_snapshot: [
    `GET ${GARMIN_ENDPOINTS.DAILY_SUMMARY}`,
    `GET ${GARMIN_ENDPOINTS.BODY_BATTERY}`,
    `GET ${GARMIN_ENDPOINTS.SLEEP_DAILY}`,
    `GET ${GARMIN_ENDPOINTS.HRV_DAILY}`,
  ],

  // 2. Tool Sleep Details
  garmin_get_sleep_details: [`GET ${GARMIN_ENDPOINTS.SLEEP_DAILY}`],

  // 3. Tool Body Battery
  garmin_get_body_battery: [`GET ${GARMIN_ENDPOINTS.BODY_BATTERY}`],

  // 4. Tool Overnight HRV
  garmin_get_hrv_data: [`GET ${GARMIN_ENDPOINTS.HRV_DAILY}`],

  // 5. Tool Daily Summary
  garmin_get_daily_summary: [`GET ${GARMIN_ENDPOINTS.DAILY_SUMMARY}`],

  // 6. Tool Heart Rate Zones
  garmin_get_heart_rate_zones: [`GET ${GARMIN_ENDPOINTS.HEART_RATE_ZONES}`],

  // 7. Tool Fitness Age
  garmin_get_fitness_age: [`GET ${GARMIN_ENDPOINTS.FITNESS_AGE}`],

  // 8. Tool User Profile Settings
  garmin_get_user_profile: [`GET ${GARMIN_ENDPOINTS.USER_PROFILE}`],

  // 9. Tool Daily Heart Rate Intraday
  garmin_get_daily_heart_rate_intraday: [`GET ${GARMIN_ENDPOINTS.DAILY_HEART_RATE}`],

  // 10. Tool SpO2 Data
  garmin_get_spo2_data: [`GET ${GARMIN_ENDPOINTS.SPO2_DAILY}`],

  // 11. Tool Sleep Summaries Range
  garmin_get_sleep_summaries_range: [`GET ${GARMIN_ENDPOINTS.SLEEP_SUMMARIES_RANGE}`],

  // 12. Tool HRV Range
  garmin_get_hrv_range: [`GET ${GARMIN_ENDPOINTS.HRV_RANGE}`],

  // 13. Tool Stress Range
  garmin_get_stress_range: [`GET ${GARMIN_ENDPOINTS.STRESS_RANGE}`],

  // 14. Tool Weight Data Range
  garmin_get_weight_data: [`GET ${GARMIN_ENDPOINTS.WEIGHT_RANGE}`],

  // 15. Tool Cari Aktivitas
  garmin_search_activities: [`GET ${GARMIN_ENDPOINTS.ACTIVITIES_SEARCH}`],

  // 16. Tool Detail Aktivitas (Splits + Cardiac Drift)
  garmin_get_activity_details: [`GET ${GARMIN_ENDPOINTS.ACTIVITY_DETAILS}`],

  // 17. Tool Workouts Terkait Aktivitas
  garmin_get_activity_workouts: [`GET ${GARMIN_ENDPOINTS.ACTIVITY_WORKOUTS}`],

  // 18. Tool Streams Telemetri FIT (Biner)
  garmin_get_activity_streams: [`GET ${GARMIN_ENDPOINTS.ACTIVITY_FIT_DOWNLOAD}`],

  // 19. Tool Komparasi Head-to-Head (memanggil detail 2 kali)
  garmin_compare_activities: [`GET ${GARMIN_ENDPOINTS.ACTIVITY_DETAILS}`],

  // 20. Tool Rekor Pribadi / Upaya Terbaik (memanggil search activities)
  garmin_get_personal_records: [`GET ${GARMIN_ENDPOINTS.ACTIVITIES_SEARCH}`],
};

/**
 * Endpoint yang sengaja dilewati (di luar scope proyek) beserta alasannya.
 */
export const ALLOWLIST_OUT_OF_SCOPE: Partial<Record<MethodPath, string>> = {
  [`GET ${GARMIN_ENDPOINTS.MENSTRUAL_SUMMARY}`]:
    "Menstrual cycle summary di luar scope karena atlet/pengguna target adalah laki-laki.",
  [`GET ${GARMIN_ENDPOINTS.MENSTRUAL_DAYVIEW}`]:
    "Menstrual cycle day view di luar scope karena atlet/pengguna target adalah laki-laki.",
};

export interface KnownGapEntry {
  gapId: "A" | "B" | "C" | "D" | "E" | "F" | "G";
  phase: "Phase 2" | "Deferred";
  reason: string;
}

/**
 * Daftar endpoint yang belum dibuatkan tool (Known Gaps) beserta alasan tertulis.
 */
export const KNOWN_GAPS = {
  [`GET ${GARMIN_ENDPOINTS.STEPS_RANGE}`]: {
    gapId: "A",
    phase: "Phase 2",
    reason:
      "Rentang data langkah kaki harian (steps) belum memiliki dedicated tool; dijadwalkan untuk diimplementasikan pada Fase 2.",
  },
  [`GET ${GARMIN_ENDPOINTS.DAILY_SUMMARIES_V2}`]: {
    gapId: "B",
    phase: "Phase 2",
    reason:
      "Daily user summaries v2 rentang hingga 1 tahun belum diimplementasikan; dijadwalkan untuk diimplementasikan pada Fase 2.",
  },
  [`GET ${GARMIN_ENDPOINTS.WELLNESS_ACTIVITIES_RANGE}`]: {
    gapId: "C",
    phase: "Phase 2",
    reason:
      "Aktivitas wellness non-sport (walking, breathwork, dsb.) rentang tanggal belum diimplementasikan; dijadwalkan untuk Fase 2.",
  },
  [`GET ${GARMIN_ENDPOINTS.HYDRATION_RANGE}`]: {
    gapId: "D",
    phase: "Phase 2",
    reason:
      "Data hidrasi harian (hydration) rentang hingga 31 hari belum diimplementasikan; dijadwalkan untuk Fase 2.",
  },
  [`GET ${GARMIN_ENDPOINTS.FOOD_LOGS}`]: {
    gapId: "E",
    phase: "Deferred",
    reason:
      "Log nutrisi dan makanan ditunda karena fokus integrasi endurance coaching saat ini berada pada metrik lari dan pemulihan kardiovaskular.",
  },
  [`GET ${GARMIN_ENDPOINTS.WEIGHT_ALL}`]: {
    gapId: "F",
    phase: "Deferred",
    reason:
      "Endpoint weight/all ditunda karena pemantauan berat badan harian dan tren telah tercakup oleh garmin_get_weight_data (weight/range).",
  },
  [`GET ${GARMIN_ENDPOINTS.WEIGHT_GOAL}`]: {
    gapId: "G",
    phase: "Deferred",
    reason:
      "Target berat badan (weight goal) efektif ditunda sementara karena bukan metrik utama analisis performa endurance.",
  },
} as const satisfies Partial<Record<MethodPath, KnownGapEntry>>;

export interface CoverageAuditResult {
  valid: boolean;
  serverToolsMissingFromRegistry: string[];
  registryEndpointsMissingFromSpec: string[];
  unhandledSpecEndpoints: string[];
  ratchetAllowlistViolations: string[];
  ratchetKnownGapsViolations: string[];
  invalidReasonViolations: string[];
  summary: {
    coveredEndpointsCount: number;
    allowlistCount: number;
    knownGapsCount: number;
    totalSpecEndpointsCount: number;
  };
}

/**
 * Mengekstrak semua "METHOD path" dari OpenAPI spec object.
 */
export function extractSpecMethodPaths(spec: {
  paths?: Record<string, Record<string, unknown>>;
}): MethodPath[] {
  const methodPaths: MethodPath[] = [];
  for (const [routePath, methods] of Object.entries(spec.paths ?? {})) {
    for (const method of Object.keys(methods)) {
      if (["get", "post", "put", "delete", "patch"].includes(method.toLowerCase())) {
        methodPaths.push(`${method.toUpperCase()} ${routePath}` as MethodPath);
      }
    }
  }
  return methodPaths.sort();
}

/**
 * Fungsi murni untuk mengaudit kesesuaian antara OpenAPI spec, registry tools,
 * allowlist out-of-scope, dan known gaps beserta mekanisme ratchet.
 */
export function auditCoverage(
  spec: { paths?: Record<string, Record<string, unknown>> },
  registry: Record<string, MethodPath[]>,
  allowlist: Partial<Record<MethodPath, string>>,
  knownGaps: Partial<Record<MethodPath, KnownGapEntry>>,
  registeredServerTools?: string[],
): CoverageAuditResult {
  const specMethodPaths = extractSpecMethodPaths(spec);
  const coveredToolEndpoints = new Set<MethodPath>(Object.values(registry).flat());

  const serverToolsMissingFromRegistry: string[] = [];
  if (registeredServerTools) {
    const registryTools = Object.keys(registry);
    for (const tool of registeredServerTools) {
      if (!registryTools.includes(tool)) {
        serverToolsMissingFromRegistry.push(tool);
      }
    }
  }

  const registryEndpointsMissingFromSpec: string[] = [];
  for (const [toolName, endpoints] of Object.entries(registry)) {
    for (const ep of endpoints) {
      if (!specMethodPaths.includes(ep)) {
        registryEndpointsMissingFromSpec.push(`${toolName} -> ${ep}`);
      }
    }
  }

  const unhandledSpecEndpoints: string[] = [];
  for (const specEp of specMethodPaths) {
    const hasTool = coveredToolEndpoints.has(specEp);
    const isOutOfScope = specEp in allowlist;
    const isKnownGap = specEp in knownGaps;

    if (!hasTool && !isOutOfScope && !isKnownGap) {
      unhandledSpecEndpoints.push(specEp);
    }
  }

  const ratchetAllowlistViolations: string[] = [];
  for (const allowEp of Object.keys(allowlist) as MethodPath[]) {
    if (!specMethodPaths.includes(allowEp)) {
      ratchetAllowlistViolations.push(`${allowEp} (tidak ada di spec)`);
    }
    if (coveredToolEndpoints.has(allowEp)) {
      ratchetAllowlistViolations.push(`${allowEp} (sudah memiliki tool aktif)`);
    }
  }

  const ratchetKnownGapsViolations: string[] = [];
  for (const gapEp of Object.keys(knownGaps) as MethodPath[]) {
    if (!specMethodPaths.includes(gapEp)) {
      ratchetKnownGapsViolations.push(`${gapEp} (tidak ada di spec)`);
    }
    if (coveredToolEndpoints.has(gapEp)) {
      ratchetKnownGapsViolations.push(`${gapEp} (sudah memiliki tool aktif)`);
    }
  }

  const invalidReasonViolations: string[] = [];
  for (const [ep, reason] of Object.entries(allowlist)) {
    if (!reason || typeof reason !== "string" || reason.trim().length < 10) {
      invalidReasonViolations.push(`Allowlist ${ep}: alasan tidak memadai`);
    }
  }
  for (const [ep, gap] of Object.entries(knownGaps)) {
    if (!gap?.reason || typeof gap.reason !== "string" || gap.reason.trim().length < 10) {
      invalidReasonViolations.push(`KnownGap ${ep}: alasan tidak memadai`);
    }
  }

  const valid =
    serverToolsMissingFromRegistry.length === 0 &&
    registryEndpointsMissingFromSpec.length === 0 &&
    unhandledSpecEndpoints.length === 0 &&
    ratchetAllowlistViolations.length === 0 &&
    ratchetKnownGapsViolations.length === 0 &&
    invalidReasonViolations.length === 0;

  return {
    valid,
    serverToolsMissingFromRegistry,
    registryEndpointsMissingFromSpec,
    unhandledSpecEndpoints,
    ratchetAllowlistViolations,
    ratchetKnownGapsViolations,
    invalidReasonViolations,
    summary: {
      coveredEndpointsCount: coveredToolEndpoints.size,
      allowlistCount: Object.keys(allowlist).length,
      knownGapsCount: Object.keys(knownGaps).length,
      totalSpecEndpointsCount: specMethodPaths.length,
    },
  };
}
