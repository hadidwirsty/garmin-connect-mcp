/**
 * HTTP Client untuk Garmin Connect Personal API.
 * Menangani otomatisasi autentikasi Bearer, error handling, retry 401, dan mode sandbox.
 */

import { GarminAuthManager } from "./auth.js";
import { MockGarminClient } from "./mock-client.js";
import { config } from "../config.js";

import type {
  GarminActivitySummary,
  GarminBodyBatteryReports,
  GarminDailyHeartRate,
  GarminDailySleep,
  GarminDailySummary,
  GarminFitnessAge,
  GarminHeartRateZone,
  GarminHrvData,
  GarminHrvRangeData,
  GarminSleepSummaryItem,
  GarminSpo2Data,
  GarminStressRangeItem,
  GarminUserProfileSettings,
  GarminWeightRangeData,
  GarminWorkoutSummary,
} from "../types/garmin-api.js";
import type { ApiResult } from "../types/mcp.js";

export interface SearchActivitiesParams {
  start?: number;
  limit?: number;
  activityType?: string;
  activitySubType?: string;
  startDate?: string;
  endDate?: string;
  sortOrder?: "asc" | "desc";
}

export interface GarminClientOptions {
  baseUrl?: string;
  authManager?: GarminAuthManager;
  fetchFn?: typeof fetch;
  isSandbox?: boolean;
  cacheFilePath?: string;
}

export class GarminHttpClient {
  private baseUrl: string;
  private authManager: GarminAuthManager;
  private fetchFn: typeof fetch;
  private isSandbox: boolean;
  private mockClient: MockGarminClient;

  constructor(options: GarminClientOptions = {}) {
    this.baseUrl = options.baseUrl ?? config.baseUrl;
    this.authManager =
      options.authManager ??
      new GarminAuthManager({ cacheFilePath: options.cacheFilePath });
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.isSandbox = options.isSandbox ?? config.isSandbox;
    this.mockClient = new MockGarminClient();
  }

  private async request<T>(
    endpoint: string,
    options: {
      params?: Record<string, string | number | undefined>;
      responseType?: "json" | "arrayBuffer";
    } = {},
  ): Promise<ApiResult<T>> {
    const url = new URL(endpoint, this.baseUrl);
    if (options.params) {
      for (const [key, value] of Object.entries(options.params)) {
        if (value !== undefined) {
          url.searchParams.set(key, String(value));
        }
      }
    }

    const executeFetch = async (token: string) => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
      };
      if (options.responseType !== "arrayBuffer") {
        headers.Accept = "application/json";
      }
      return this.fetchFn(url.toString(), {
        method: "GET",
        headers,
      });
    };

    try {
      let token = await this.authManager.getAccessToken();
      let response = await executeFetch(token);

      // Tangani token kedaluwarsa (401) dengan retry sekali
      if (response.status === 401) {
        this.authManager.invalidateToken();
        token = await this.authManager.getAccessToken();
        response = await executeFetch(token);
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => "");
        return {
          error: true,
          statusCode: response.status,
          message: `Garmin API error (${response.status} ${response.statusText}): ${errorText}`,
        };
      }

      if (options.responseType === "arrayBuffer") {
        const buffer = await response.arrayBuffer();
        return { data: buffer as unknown as T };
      }

      const json = (await response.json()) as T;
      return { data: json };
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        error: true,
        message: `Gagal memanggil Garmin API: ${message}`,
      };
    }
  }

  public async getDailySummary(date: string): Promise<ApiResult<GarminDailySummary>> {
    if (this.isSandbox) return this.mockClient.getDailySummary(date);
    return this.request<GarminDailySummary>("/usersummary-service/usersummary/daily", {
      params: { calendarDate: date },
    });
  }

  public async getBodyBattery(
    startDate: string,
    endDate: string,
    chunks?: number,
  ): Promise<ApiResult<GarminBodyBatteryReports>> {
    if (this.isSandbox) return this.mockClient.getBodyBattery(startDate, endDate, chunks);
    return this.request<GarminBodyBatteryReports>(
      "/wellness-service/wellness/bodyBattery/reports/daily",
      {
        params: { startDate, endDate, chunks },
      },
    );
  }

  public async getSleep(date: string): Promise<ApiResult<GarminDailySleep>> {
    if (this.isSandbox) return this.mockClient.getSleep(date);
    return this.request<GarminDailySleep>("/sleep-service/sleep/dailySleep", {
      params: { date },
    });
  }

  public async getHrv(date: string): Promise<ApiResult<GarminHrvData>> {
    if (this.isSandbox) return this.mockClient.getHrv(date);
    return this.request<GarminHrvData>(`/hrv-service/hrv/${date}`);
  }

  public async getHeartRateZones(): Promise<ApiResult<GarminHeartRateZone[]>> {
    if (this.isSandbox) return this.mockClient.getHeartRateZones();
    return this.request<GarminHeartRateZone[]>("/biometric-service/heartRateZones/v2");
  }

  public async searchActivities(
    params: SearchActivitiesParams = {},
  ): Promise<ApiResult<GarminActivitySummary[]>> {
    if (this.isSandbox) return this.mockClient.searchActivities();
    return this.request<GarminActivitySummary[]>(
      "/activitylist-service/activities/search/activities",
      {
        params: {
          start: params.start,
          limit: params.limit,
          activityType: params.activityType,
          activitySubType: params.activitySubType,
          startDate: params.startDate,
          endDate: params.endDate,
          sortOrder: params.sortOrder,
        },
      },
    );
  }

  public async getActivityDetails(activityId: number): Promise<ApiResult<GarminActivitySummary>> {
    if (this.isSandbox) return this.mockClient.getActivityDetails(activityId);
    return this.request<GarminActivitySummary>(`/activity-service/activity/${activityId}`);
  }

  public async downloadActivityFit(activityId: number): Promise<ApiResult<ArrayBuffer>> {
    if (this.isSandbox) return this.mockClient.downloadActivityFit(activityId);
    return this.request<ArrayBuffer>(`/download-service/files/activity/${activityId}`, {
      responseType: "arrayBuffer",
    });
  }

  public async getFitnessAge(date: string): Promise<ApiResult<GarminFitnessAge>> {
    if (this.isSandbox) return this.mockClient.getFitnessAge(date);
    return this.request<GarminFitnessAge>(`/fitnessage-service/fitnessage/v2/${date}`);
  }

  public async getUserProfile(): Promise<ApiResult<GarminUserProfileSettings>> {
    if (this.isSandbox) return this.mockClient.getUserProfile();
    return this.request<GarminUserProfileSettings>("/userprofile-service/userprofile/settings");
  }

  public async getDailyHeartRateIntraday(date: string): Promise<ApiResult<GarminDailyHeartRate>> {
    if (this.isSandbox) return this.mockClient.getDailyHeartRateIntraday(date);
    return this.request<GarminDailyHeartRate>("/wellness-service/wellness/dailyHeartRate", {
      params: { date },
    });
  }

  public async getSpo2(date: string): Promise<ApiResult<GarminSpo2Data>> {
    if (this.isSandbox) return this.mockClient.getSpo2(date);
    return this.request<GarminSpo2Data>(`/wellness-service/wellness/daily/spo2acclimation/${date}`);
  }

  public async getSleepSummariesRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminSleepSummaryItem[]>> {
    if (this.isSandbox) return this.mockClient.getSleepSummariesRange(startDate, endDate);
    return this.request<GarminSleepSummaryItem[]>("/sleep-service/sleep/dailySleepSummariesByDate", {
      params: { startDate, endDate },
    });
  }

  public async getHrvRange(fromDate: string, toDate: string): Promise<ApiResult<GarminHrvRangeData>> {
    if (this.isSandbox) return this.mockClient.getHrvRange(fromDate, toDate);
    return this.request<GarminHrvRangeData>(`/hrv-service/hrv/daily/${fromDate}/${toDate}`);
  }

  public async getStressRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminStressRangeItem[]>> {
    if (this.isSandbox) return this.mockClient.getStressRange(startDate, endDate);
    return this.request<GarminStressRangeItem[]>(
      `/usersummary-service/stats/stress/daily/${startDate}/${endDate}`,
    );
  }

  public async getWeightRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminWeightRangeData>> {
    if (this.isSandbox) return this.mockClient.getWeightRange(startDate, endDate);
    return this.request<GarminWeightRangeData>(`/weight-service/weight/range/${startDate}/${endDate}`);
  }

  public async getActivityWorkouts(activityId: number): Promise<ApiResult<GarminWorkoutSummary[]>> {
    if (this.isSandbox) return this.mockClient.getActivityWorkouts(activityId);
    return this.request<GarminWorkoutSummary[]>(`/activity-service/activity/${activityId}/workouts`);
  }
}

export const defaultGarminClient = new GarminHttpClient();
