/**
 * HTTP Client untuk Garmin Connect Personal API.
 * Menangani otomatisasi autentikasi Bearer, error handling, retry 401, dan mode sandbox.
 */

import {
  GarminAuthError,
  GarminAuthManager,
  MAX_ERROR_BODY_LENGTH,
  sanitizeMessage,
  truncateSanitizedBody,
} from "./auth.js";
import { GARMIN_ENDPOINTS, buildEndpoint } from "./endpoints.js";
import { MockGarminClient } from "./mock-client.js";
import {
  fetchChunkedRange,
  mergeBodyBatteryReports,
  mergeDailyHydration,
  mergeDailySummariesV2,
  mergeHrvRangeData,
  mergeSleepSummaries,
  mergeStepsDailyStats,
  mergeStressRange,
  mergeWeightRangeData,
  mergeWellnessActivitiesRange,
} from "./range.js";
import { config } from "../config.js";

import type {
  GarminActivitySummary,
  GarminBodyBatteryReports,
  GarminDailyHeartRate,
  GarminDailyHydration,
  GarminDailySleep,
  GarminDailySummariesV2Response,
  GarminDailySummary,
  GarminFitnessAge,
  GarminHeartRateZone,
  GarminHrvData,
  GarminHrvRangeData,
  GarminSleepSummaryItem,
  GarminSpo2Data,
  GarminStepsDailyStat,
  GarminStressRangeItem,
  GarminUserProfileSettings,
  GarminWeightRangeData,
  GarminWellnessActivitySummary,
  GarminWorkoutSummary,
} from "../types/garmin-api.js";
import type { ApiResult, GarminErrorCode } from "../types/mcp.js";

export const DEFAULT_REQUEST_TIMEOUT_MS = 30000;
export const DEFAULT_RETRY_BACKOFF_MS = 300;
export const MAX_FIT_DOWNLOAD_BYTES = 25 * 1024 * 1024;
export const RETRYABLE_HTTP_STATUSES = new Set([502, 503, 504]);

export interface SearchActivitiesParams {
  start?: number;
  limit?: number;
  activityType?: string;
  activitySubType?: string;
  eventType?: string;
  favorite?: number;
  excludedActivitySubType?: string[];
  requiredField?: string[];
  minDistance?: number;
  maxDistance?: number;
  minDuration?: number;
  maxDuration?: number;
  minElevation?: number;
  maxElevation?: number;
  startDate?: string;
  endDate?: string;
  sortOrder?: "asc" | "desc";
  sortBy?: string;
  search?: string;
  excludeChildren?: boolean;
}

export interface GarminClientOptions {
  baseUrl?: string;
  authManager?: GarminAuthManager;
  fetchFn?: typeof fetch;
  isSandbox?: boolean;
  cacheFilePath?: string;
  timeoutMs?: number;
  retryBackoffMs?: number;
}

export class GarminHttpClient {
  private baseUrl: string;
  public authManager: GarminAuthManager;
  private fetchFn: typeof fetch;
  private isSandbox: boolean;
  private mockClient: MockGarminClient;
  private timeoutMs: number;
  private retryBackoffMs: number;

  constructor(options: GarminClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? config.baseUrl;
    this.authManager =
      options.authManager ??
      new GarminAuthManager({ cacheFilePath: options.cacheFilePath });
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.isSandbox = options.isSandbox ?? config.isSandbox;
    this.mockClient = new MockGarminClient();
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.retryBackoffMs = options.retryBackoffMs ?? DEFAULT_RETRY_BACKOFF_MS;
  }

  public get isSandboxMode(): boolean {
    return this.isSandbox;
  }

  private async request<T>(
    endpoint: string,
    options: {
      params?: Record<
        string,
        string | number | boolean | Array<string | number> | undefined
      >;
      responseType?: "json" | "arrayBuffer";
      emptyValue?: T;
    } = {},
  ): Promise<ApiResult<T>> {
    const url = new URL(endpoint, this.baseUrl);
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined) {
          if (Array.isArray(value)) {
            for (const item of value) {
              if (item !== undefined) {
                url.searchParams.append(key, String(item));
              }
            }
          } else {
            url.searchParams.set(key, String(value));
          }
        }
      }
    }

    const executeFetchSingle = async (token: string, signal: AbortSignal) => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (options.responseType !== "arrayBuffer") {
        headers.Accept = "application/json";
      }
      return this.fetchFn(url.toString(), {
        method: "GET",
        headers,
        redirect: "error",
        signal,
      });
    };

    let token: string;
    try {
      token = await this.authManager.getAccessToken();
    } catch (err: unknown) {
      if (
        err instanceof GarminAuthError ||
        (typeof err === "object" && err !== null && "errorCode" in err)
      ) {
        const authErr = err as {
          errorCode?: GarminErrorCode;
          statusCode?: number;
          message?: string;
        };
        return {
          error: true,
          errorCode: authErr.errorCode ?? "AUTH_KEY_REJECTED",
          statusCode: authErr.statusCode,
          message: authErr.message ?? String(err),
        };
      }
      const msg = err instanceof Error ? err.message : String(err);
      return {
        error: true,
        errorCode: "NETWORK_ERROR",
        message: sanitizeMessage(
          `Gagal autentikasi Garmin: ${msg} / Authentication failed: ${msg}`,
          this.authManager.getApiKey?.(),
        ),
      };
    }

    let response: Response | undefined;
    let lastNetErr: unknown;

    // 1. Percobaan pertama pemanggilan data dengan timeout eksplisit (AbortSignal)
    try {
      response = await executeFetchSingle(token, AbortSignal.timeout(this.timeoutMs));
    } catch (netErr: unknown) {
      lastNetErr = netErr;
    }

    // 2. Evaluasi apakah perlu retry SATU kali:
    // Retry HANYA jika terjadi NETWORK_ERROR / timeout ATAU status HTTP 502, 503, 504.
    // JANGAN retry untuk 400, 401, 403, atau 429.
    const shouldRetry =
      lastNetErr !== undefined ||
      (response !== undefined && RETRYABLE_HTTP_STATUSES.has(response.status));

    if (shouldRetry) {
      await new Promise((resolve) => setTimeout(resolve, this.retryBackoffMs));
      try {
        response = await executeFetchSingle(token, AbortSignal.timeout(this.timeoutMs));
        lastNetErr = undefined;
      } catch (retryErr: unknown) {
        lastNetErr = retryErr;
        response = undefined;
      }
    }

    // Jika terjadi kegagalan jaringan atau timeout setelah retry
    if (lastNetErr !== undefined || response === undefined) {
      const isTimeout =
        (lastNetErr instanceof Error &&
          (lastNetErr.name === "TimeoutError" || lastNetErr.name === "AbortError")) ||
        String(lastNetErr).toLowerCase().includes("timeout") ||
        String(lastNetErr).toLowerCase().includes("abort");

      const rawMsg = lastNetErr instanceof Error ? lastNetErr.message : String(lastNetErr);
      const errorDetail = isTimeout
        ? `Permintaan ke server Garmin waktu habis (timeout setelah ${this.timeoutMs}ms) / Request to Garmin server timed out after ${this.timeoutMs}ms`
        : `Koneksi jaringan ke server Garmin gagal: ${rawMsg} / Network connection to Garmin server failed: ${rawMsg}`;

      return {
        error: true,
        errorCode: "NETWORK_ERROR",
        message: sanitizeMessage(errorDetail, token, this.authManager.getApiKey?.()),
      };
    }

    // Tangani token kedaluwarsa (401) dengan refresh dan retry satu kali
    if (response.status === 401) {
      this.authManager.invalidateToken();
      try {
        token = await this.authManager.getAccessToken();
      } catch (err: unknown) {
        if (
          err instanceof GarminAuthError ||
          (typeof err === "object" && err !== null && "errorCode" in err)
        ) {
          const authErr = err as {
            errorCode?: GarminErrorCode;
            statusCode?: number;
            message?: string;
          };
          return {
            error: true,
            errorCode: authErr.errorCode ?? "AUTH_KEY_REJECTED",
            statusCode: authErr.statusCode,
            message: authErr.message ?? String(err),
          };
        }
        return {
          error: true,
          errorCode: "AUTH_KEY_REJECTED",
          message: sanitizeMessage(
            `Gagal memperbarui token setelah 401: ${err instanceof Error ? err.message : String(err)}`,
            token,
            this.authManager.getApiKey?.(),
          ),
        };
      }

      try {
        response = await executeFetchSingle(token, AbortSignal.timeout(this.timeoutMs));
      } catch (netErr: unknown) {
        const msg = netErr instanceof Error ? netErr.message : String(netErr);
        return {
          error: true,
          errorCode: "NETWORK_ERROR",
          message: sanitizeMessage(
            `Koneksi jaringan ke server Garmin gagal saat retry: ${msg} / Network connection to Garmin server failed during retry: ${msg}`,
            token,
            this.authManager.getApiKey?.(),
          ),
        };
      }

      // Bila setelah refresh token tetap 401 -> AUTH_TOKEN_REJECTED
      if (response.status === 401) {
        return {
          error: true,
          errorCode: "AUTH_TOKEN_REJECTED",
          statusCode: 401,
          message:
            "Akses ditolak (HTTP 401): Bearer token tidak valid atau ditolak oleh server setelah percobaan pembaruan token. / Access denied (HTTP 401): Bearer token is invalid or rejected by the server after token refresh attempt.",
        };
      }
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const sanitizedBody = truncateSanitizedBody(
        errorText,
        MAX_ERROR_BODY_LENGTH,
        token,
        this.authManager.getApiKey?.(),
      );

      if (response.status === 429) {
        const rawRetryAfter = response.headers?.get?.("Retry-After");
        const retryAfter = rawRetryAfter
          ? truncateSanitizedBody(rawRetryAfter, 64, token, this.authManager.getApiKey?.())
          : undefined;
        const retryInfoId = retryAfter
          ? ` Silakan coba lagi setelah ${retryAfter} detik.`
          : ` Silakan coba lagi beberapa saat kemudian.`;
        const retryInfoEn = retryAfter
          ? ` Please retry after ${retryAfter} seconds.`
          : ` Please try again later.`;
        return {
          error: true,
          errorCode: "RATE_LIMITED",
          statusCode: 429,
          retryAfter,
          message: `Batas laju permintaan terlampaui (HTTP 429).${retryInfoId} / Rate limit exceeded (HTTP 429).${retryInfoEn}`,
        };
      }

      if (response.status >= 500 && response.status < 600) {
        return {
          error: true,
          errorCode: "UPSTREAM_ERROR",
          statusCode: response.status,
          message: `Terjadi kesalahan internal pada server Garmin (HTTP ${response.status}). Silakan coba beberapa saat lagi. / Internal error occurred on Garmin upstream server (HTTP ${response.status}). Please try again later.`,
        };
      }

      if (response.status === 400) {
        return {
          error: true,
          errorCode: "BAD_REQUEST",
          statusCode: 400,
          message: `Permintaan tidak valid (HTTP 400). Konteks: ${sanitizedBody || response.statusText} / Bad request (HTTP 400). Context: ${sanitizedBody || response.statusText}`,
        };
      }

      return {
        error: true,
        statusCode: response.status,
        message: `Garmin API error (${response.status} ${response.statusText}): ${sanitizedBody}`,
      };
    }

    if (options.responseType === "arrayBuffer") {
      const contentLengthHeader = response.headers?.get?.("content-length");
      if (contentLengthHeader) {
        const parsedLength = Number(contentLengthHeader);
        if (Number.isFinite(parsedLength) && parsedLength > MAX_FIT_DOWNLOAD_BYTES) {
          return {
            error: true,
            errorCode: "UPSTREAM_ERROR",
            message: `Ukuran file FIT (${parsedLength} byte) melebihi batas keamanan ${MAX_FIT_DOWNLOAD_BYTES} byte.`,
          };
        }
      }
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (err) {
        const safeErr = sanitizeMessage(
          err instanceof Error ? err.message : String(err),
          token,
          this.authManager.getApiKey?.(),
        );
        return {
          error: true,
          errorCode: "NETWORK_ERROR",
          message: `Gagal membaca data biner FIT dari server Garmin: ${safeErr} / Failed to read FIT binary payload from Garmin server: ${safeErr}`,
        };
      }
      if (buffer.byteLength > MAX_FIT_DOWNLOAD_BYTES) {
        return {
          error: true,
          errorCode: "UPSTREAM_ERROR",
          message: `Ukuran file FIT (${buffer.byteLength} byte) melebihi batas keamanan ${MAX_FIT_DOWNLOAD_BYTES} byte.`,
        };
      }
      return { data: buffer as unknown as T };
    }

    let text = "";
    if (typeof response.text === "function") {
      try {
        text = await response.text();
      } catch (err) {
        const safeErr = sanitizeMessage(
          err instanceof Error ? err.message : String(err),
          token,
          this.authManager.getApiKey?.(),
        );
        return {
          error: true,
          errorCode: "NETWORK_ERROR",
          message: `Gagal membaca respons teks dari server Garmin: ${safeErr} / Failed to read response body from Garmin server: ${safeErr}`,
        };
      }
    } else if (typeof response.json === "function") {
      try {
        const json = await response.json();
        return { data: json as T };
      } catch {
        return {
          error: true,
          errorCode: "UPSTREAM_ERROR",
          message: `Gagal mem-parsing respons JSON dari Garmin API (HTTP ${response.status}). / Failed to parse JSON response from Garmin API (HTTP ${response.status}).`,
        };
      }
    }

    if (!text || text.trim() === "") {
      return { data: (options.emptyValue ?? {}) as T };
    }

    try {
      const json = JSON.parse(text) as T;
      return { data: json };
    } catch {
      return {
        error: true,
        errorCode: "UPSTREAM_ERROR",
        message:
          "Respons server Garmin bukan format JSON yang valid / Garmin upstream response is not valid JSON",
      };
    }
  }

  public async getDailySummary(date: string): Promise<ApiResult<GarminDailySummary>> {
    if (this.isSandbox) return this.mockClient.getDailySummary(date);
    return this.request<GarminDailySummary>(GARMIN_ENDPOINTS.DAILY_SUMMARY, {
      params: { calendarDate: date },
    });
  }

  public async getBodyBattery(
    startDate: string,
    endDate: string,
    chunks?: number,
  ): Promise<ApiResult<GarminBodyBatteryReports>> {
    if (this.isSandbox) return this.mockClient.getBodyBattery(startDate, endDate, chunks);
    return fetchChunkedRange<GarminBodyBatteryReports>({
      endpoint: GARMIN_ENDPOINTS.BODY_BATTERY,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminBodyBatteryReports>(GARMIN_ENDPOINTS.BODY_BATTERY, {
          params: { startDate: s, endDate: e, chunks },
          emptyValue: [],
        }),
      mergeFn: mergeBodyBatteryReports,
    });
  }

  public async getSleep(date: string): Promise<ApiResult<GarminDailySleep>> {
    if (this.isSandbox) return this.mockClient.getSleep(date);
    return this.request<GarminDailySleep>(GARMIN_ENDPOINTS.SLEEP_DAILY, {
      params: { date },
    });
  }

  public async getHrv(date: string): Promise<ApiResult<GarminHrvData>> {
    if (this.isSandbox) return this.mockClient.getHrv(date);
    return this.request<GarminHrvData>(
      buildEndpoint(GARMIN_ENDPOINTS.HRV_DAILY, { calendarDate: date }),
    );
  }

  public async getHeartRateZones(): Promise<ApiResult<GarminHeartRateZone[]>> {
    if (this.isSandbox) return this.mockClient.getHeartRateZones();
    return this.request<GarminHeartRateZone[]>(GARMIN_ENDPOINTS.HEART_RATE_ZONES, {
      emptyValue: [],
    });
  }

  public async searchActivities(
    params: SearchActivitiesParams = {},
  ): Promise<ApiResult<GarminActivitySummary[]>> {
    if (this.isSandbox) return this.mockClient.searchActivities();
    return this.request<GarminActivitySummary[]>(
      GARMIN_ENDPOINTS.ACTIVITIES_SEARCH,
      {
        emptyValue: [],
        params: {
          start: params.start,
          limit: params.limit,
          activityType: params.activityType,
          activitySubType: params.activitySubType,
          eventType: params.eventType,
          favorite: params.favorite,
          excludedActivitySubType: params.excludedActivitySubType,
          requiredField: params.requiredField,
          minDistance: params.minDistance,
          maxDistance: params.maxDistance,
          minDuration: params.minDuration,
          maxDuration: params.maxDuration,
          minElevation: params.minElevation,
          maxElevation: params.maxElevation,
          startDate: params.startDate,
          endDate: params.endDate,
          sortOrder: params.sortOrder,
          sortBy: params.sortBy,
          search: params.search,
          excludeChildren: params.excludeChildren,
        },
      },
    );
  }

  public async getActivityDetails(activityId: number): Promise<ApiResult<GarminActivitySummary>> {
    if (this.isSandbox) return this.mockClient.getActivityDetails(activityId);
    return this.request<GarminActivitySummary>(
      buildEndpoint(GARMIN_ENDPOINTS.ACTIVITY_DETAILS, { activityId }),
    );
  }

  public async downloadActivityFit(activityId: number): Promise<ApiResult<ArrayBuffer>> {
    if (this.isSandbox) return this.mockClient.downloadActivityFit(activityId);
    return this.request<ArrayBuffer>(
      buildEndpoint(GARMIN_ENDPOINTS.ACTIVITY_FIT_DOWNLOAD, { activityId }),
      {
        responseType: "arrayBuffer",
      },
    );
  }

  public async getFitnessAge(date: string): Promise<ApiResult<GarminFitnessAge>> {
    if (this.isSandbox) return this.mockClient.getFitnessAge(date);
    return this.request<GarminFitnessAge>(
      buildEndpoint(GARMIN_ENDPOINTS.FITNESS_AGE, { calendarDate: date }),
    );
  }

  public async getUserProfile(): Promise<ApiResult<GarminUserProfileSettings>> {
    if (this.isSandbox) return this.mockClient.getUserProfile();
    return this.request<GarminUserProfileSettings>(GARMIN_ENDPOINTS.USER_PROFILE);
  }

  public async getDailyHeartRateIntraday(date: string): Promise<ApiResult<GarminDailyHeartRate>> {
    if (this.isSandbox) return this.mockClient.getDailyHeartRateIntraday(date);
    return this.request<GarminDailyHeartRate>(GARMIN_ENDPOINTS.DAILY_HEART_RATE, {
      params: { date },
    });
  }

  public async getSpo2(date: string): Promise<ApiResult<GarminSpo2Data>> {
    if (this.isSandbox) return this.mockClient.getSpo2(date);
    return this.request<GarminSpo2Data>(
      buildEndpoint(GARMIN_ENDPOINTS.SPO2_DAILY, { calendarDate: date }),
    );
  }

  public async getSleepSummariesRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminSleepSummaryItem[]>> {
    if (this.isSandbox) return this.mockClient.getSleepSummariesRange(startDate, endDate);
    return fetchChunkedRange<GarminSleepSummaryItem[]>({
      endpoint: GARMIN_ENDPOINTS.SLEEP_SUMMARIES_RANGE,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminSleepSummaryItem[]>(GARMIN_ENDPOINTS.SLEEP_SUMMARIES_RANGE, {
          params: { startDate: s, endDate: e },
          emptyValue: [],
        }),
      mergeFn: mergeSleepSummaries,
    });
  }

  public async getHrvRange(fromDate: string, toDate: string): Promise<ApiResult<GarminHrvRangeData>> {
    if (this.isSandbox) return this.mockClient.getHrvRange(fromDate, toDate);
    return fetchChunkedRange<GarminHrvRangeData>({
      endpoint: GARMIN_ENDPOINTS.HRV_RANGE,
      startDate: fromDate,
      endDate: toDate,
      adaptive: true,
      fetchFn: (s, e) =>
        this.request<GarminHrvRangeData>(
          buildEndpoint(GARMIN_ENDPOINTS.HRV_RANGE, { fromDate: s, toDate: e }),
          { emptyValue: { hrvSummaries: [] } },
        ),
      mergeFn: mergeHrvRangeData,
    });
  }

  public async getStressRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminStressRangeItem[]>> {
    if (this.isSandbox) return this.mockClient.getStressRange(startDate, endDate);
    return fetchChunkedRange<GarminStressRangeItem[]>({
      endpoint: GARMIN_ENDPOINTS.STRESS_RANGE,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminStressRangeItem[]>(
          buildEndpoint(GARMIN_ENDPOINTS.STRESS_RANGE, { startDate: s, endDate: e }),
          { emptyValue: [] },
        ),
      mergeFn: mergeStressRange,
    });
  }

  public async getWeightRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminWeightRangeData>> {
    if (this.isSandbox) return this.mockClient.getWeightRange(startDate, endDate);
    return fetchChunkedRange<GarminWeightRangeData>({
      endpoint: GARMIN_ENDPOINTS.WEIGHT_RANGE,
      startDate,
      endDate,
      adaptive: true,
      fetchFn: (s, e) =>
        this.request<GarminWeightRangeData>(
          buildEndpoint(GARMIN_ENDPOINTS.WEIGHT_RANGE, { startDate: s, endDate: e }),
          { emptyValue: { dailyWeightSummaries: [] } },
        ),
      mergeFn: mergeWeightRangeData,
    });
  }

  public async getActivityWorkouts(activityId: number): Promise<ApiResult<GarminWorkoutSummary[]>> {
    if (this.isSandbox) return this.mockClient.getActivityWorkouts(activityId);
    return this.request<GarminWorkoutSummary[]>(
      buildEndpoint(GARMIN_ENDPOINTS.ACTIVITY_WORKOUTS, { activityId }),
      { emptyValue: [] },
    );
  }

  public async getStepsRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminStepsDailyStat[]>> {
    if (this.isSandbox) return this.mockClient.getStepsRange(startDate, endDate);
    return fetchChunkedRange<GarminStepsDailyStat[]>({
      endpoint: GARMIN_ENDPOINTS.STEPS_RANGE,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminStepsDailyStat[]>(
          buildEndpoint(GARMIN_ENDPOINTS.STEPS_RANGE, { startDate: s, endDate: e }),
          { emptyValue: [] },
        ),
      mergeFn: mergeStepsDailyStats,
    });
  }

  public async getHydrationRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminDailyHydration[]>> {
    if (this.isSandbox) return this.mockClient.getHydrationRange(startDate, endDate);
    return fetchChunkedRange<GarminDailyHydration[]>({
      endpoint: GARMIN_ENDPOINTS.HYDRATION_RANGE,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminDailyHydration[]>(
          buildEndpoint(GARMIN_ENDPOINTS.HYDRATION_RANGE, { startDate: s, endDate: e }),
          { emptyValue: [] },
        ),
      mergeFn: mergeDailyHydration,
    });
  }

  public async getDailySummariesV2(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminDailySummariesV2Response>> {
    if (this.isSandbox) return this.mockClient.getDailySummariesV2(startDate, endDate);
    return fetchChunkedRange<GarminDailySummariesV2Response>({
      endpoint: GARMIN_ENDPOINTS.DAILY_SUMMARIES_V2,
      startDate,
      endDate,
      fetchFn: (s, e) =>
        this.request<GarminDailySummariesV2Response>(GARMIN_ENDPOINTS.DAILY_SUMMARIES_V2, {
          params: { startDate: s, endDate: e },
          emptyValue: { data: [] },
        }),
      mergeFn: mergeDailySummariesV2,
    });
  }

  public async getWellnessActivitiesRange(
    fromDate: string,
    untilDate: string,
  ): Promise<ApiResult<GarminWellnessActivitySummary[]>> {
    if (this.isSandbox) return this.mockClient.getWellnessActivitiesRange(fromDate, untilDate);
    return fetchChunkedRange<GarminWellnessActivitySummary[]>({
      endpoint: GARMIN_ENDPOINTS.WELLNESS_ACTIVITIES_RANGE,
      startDate: fromDate,
      endDate: untilDate,
      adaptive: true,
      fetchFn: (s, e) =>
        this.request<GarminWellnessActivitySummary[]>(
          buildEndpoint(GARMIN_ENDPOINTS.WELLNESS_ACTIVITIES_RANGE, { fromDate: s, untilDate: e }),
          { emptyValue: [] },
        ),
      mergeFn: mergeWellnessActivitiesRange,
    });
  }
}

export const defaultGarminClient = new GarminHttpClient();
