/**
 * Helper bersama untuk mengunduh dan mem-parsing file biner .FIT beserta sandbox fallback.
 */

import { FitTelemetryParser } from "../fit/parser.js";
import { isApiError } from "../types/mcp.js";

import type { GarminHttpClient } from "../client/garmin-client.js";
import type { TelemetryPoint } from "../types/biometrics.js";

export interface LoadedFitTelemetry {
  records: TelemetryPoint[];
  vo2MaxExact?: number;
  vo2MaxDisplay?: number;
}

export async function loadFitTelemetry(
  client: GarminHttpClient,
  activityId: number,
  options: {
    fallbackDurationSeconds?: number;
    allowSandboxFallback?: boolean;
  } = {},
): Promise<LoadedFitTelemetry | { error: string }> {
  const { fallbackDurationSeconds = 300, allowSandboxFallback = true } = options;

  const fitRes = await client.downloadActivityFit(activityId);
  if (isApiError(fitRes)) {
    return {
      error: `Gagal mengunduh file FIT untuk aktivitas #${activityId}: ${fitRes.message}`,
    };
  }

  let points: TelemetryPoint[] = [];
  let vo2MaxExact: number | undefined;
  let vo2MaxDisplay: number | undefined;

  try {
    const parsed = FitTelemetryParser.parse(fitRes.data);
    points = parsed.records;
    vo2MaxExact = parsed.vo2MaxExact;
    vo2MaxDisplay = parsed.vo2MaxDisplay;
  } catch (err: unknown) {
    if (allowSandboxFallback && client.isSandboxMode) {
      points = FitTelemetryParser.generateSyntheticTelemetry({
        durationSeconds: fallbackDurationSeconds,
        baseHeartRate: 154,
        baseCadence: 178,
        basePower: 268,
      });
    } else {
      const message = err instanceof Error ? err.message : String(err);
      return { error: `Gagal mem-parsing payload FIT: ${message}` };
    }
  }

  if (points.length === 0) {
    if (allowSandboxFallback && client.isSandboxMode) {
      points = FitTelemetryParser.generateSyntheticTelemetry({
        durationSeconds: fallbackDurationSeconds,
        baseHeartRate: 154,
        baseCadence: 178,
        basePower: 268,
      });
    } else {
      return { error: "File FIT tidak memuat rekaman telemetri stream untuk aktivitas ini" };
    }
  }

  return {
    records: points,
    vo2MaxExact,
    vo2MaxDisplay,
  };
}
