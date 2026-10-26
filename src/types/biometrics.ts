/**
 * Domain model untuk metrik biometrik, pemulihan, dan telemetri lari terpadu.
 */

export interface BodyBatterySnapshot {
  charged: number;
  drained: number;
  highest: number;
  lowest: number;
  latest?: number;
}

export interface SleepStagesSnapshot {
  deepSeconds: number;
  lightSeconds: number;
  remSeconds: number;
  awakeSeconds: number;
  unmeasurableSeconds: number;
}

export interface SleepSnapshot {
  score?: number;
  qualifier?: string;
  durationSeconds: number;
  stages: SleepStagesSnapshot;
  sleepNeedMinutes?: number;
}

export interface HrvSnapshot {
  status: "BALANCED" | "UNBALANCED" | "LOW" | "POOR" | "NONE" | string;
  nightlyAverage?: number;
  lastNight5MinHigh?: number;
  weeklyAverage?: number;
  baseline?: {
    low?: number;
    high?: number;
  };
  feedback?: string;
}

export interface StressSnapshot {
  dailyAverage?: number;
  maxStressLevel?: number;
  restDurationSeconds?: number;
  lowDurationSeconds?: number;
  mediumDurationSeconds?: number;
  highDurationSeconds?: number;
}

export interface DailyWellnessSnapshot {
  calendarDate: string;
  restingHeartRate?: number;
  bodyBattery: BodyBatterySnapshot;
  sleep: SleepSnapshot;
  hrv: HrvSnapshot;
  stress: StressSnapshot;
  steps: number;
  activeCalories?: number;
  totalCalories?: number;
  vigorousIntensityMinutes?: number;
}

export interface TelemetryPoint {
  timestamp: number; // Unix epoch ms
  timeOffsetSeconds: number;
  heartRate?: number;
  cadence?: number; // SPM
  power?: number; // Watts (Garmin Running Power)
  speed?: number; // m/s
  paceMinutesPerKm?: number; // min/km
  altitude?: number; // meters
  distanceMeters?: number;
  latitude?: number;
  longitude?: number;
}

export interface TelemetryStreamSummary {
  totalPoints: number;
  samplingInterval: "1s" | "5s" | "10s" | "split";
  durationSeconds: number;
  distanceMeters?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  avgCadence?: number;
  maxCadence?: number;
  avgPower?: number;
  maxPower?: number;
  avgPace?: string; // "MM:SS /km"
  elevationGainMeters?: number;
}

export interface TelemetryStreamResult {
  activityId: number;
  summary: TelemetryStreamSummary;
  records: TelemetryPoint[];
}
