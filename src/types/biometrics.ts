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
  partialErrors?: Array<{ source: string; message: string }>;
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
  vo2MaxExact?: number; // Nilai VO2 Max berpresisi desimal dari FIT message 140 (contoh: 52.34)
  vo2MaxDisplay?: number; // Nilai VO2 Max bulat standar Garmin (contoh: 52)
}

export interface TelemetryStreamResult {
  activityId: number;
  summary: TelemetryStreamSummary;
  records: TelemetryPoint[];
}

export interface DecouplingReliability {
  reliable: boolean;
  reasons: string[];
}

export interface AerobicDecouplingResult {
  method?: "streams" | "splits";
  decouplingPct?: number;
  assessment?: string;
  firstHalfEf?: number;
  secondHalfEf?: number;
  firstHalfAvgHr?: number;
  secondHalfAvgHr?: number;
  firstHalfAvgSpeed?: number;
  secondHalfAvgSpeed?: number;
  movingDurationSeconds?: number;
  reliability?: DecouplingReliability;
  fallbackReason?: string;
}

export interface ActivityComparisonMetric {
  metricName: string;
  valueA: string;
  valueB: string;
  delta: string;
  verdict: string;
}

export interface ActivityComparisonResult {
  activityA: {
    id: number;
    name: string;
    date: string;
  };
  activityB: {
    id: number;
    name: string;
    date: string;
  };
  comparisons: ActivityComparisonMetric[];
  overallVerdict: string;
}

export interface PersonalRecordItem {
  category: "1K" | "5K" | "10K" | "Half Marathon (21.1K)" | "Marathon (42.2K)" | "Longest Run";
  activityId: number;
  activityName: string;
  date: string;
  distanceMeters: number;
  durationSeconds: number;
  durationFormatted: string;
  paceFormatted: string;
  avgHeartRate?: number;
}

export interface HrZoneStat {
  zoneNumber: number;
  zoneName: string;
  minHr: number;
  maxHr: number;
  timeSeconds: number;
  percentage: number;
}

export interface ActivityWindowSegment {
  segmentIndex: number;
  startOffsetSeconds: number;
  endOffsetSeconds: number;
  durationSeconds: number;
  unrecordedSeconds: number;
  distanceMeters: number;
  distanceCalculation: "kumulatif" | "pendekatan";
  averageSpeedMps: number;
  averagePace: string;
  averageHeartRate: number;
  maxHeartRate: number;
  averageCadence?: number;
}

export interface ActivityWindowMetrics {
  distanceMeters: number;
  distanceCalculation: "kumulatif" | "pendekatan";
  averageSpeedMps: number;
  averagePace: string;
  averageHeartRate: number;
  maxHeartRate: number;
  averageCadence?: number;
}

export interface ActivityWindowResult {
  activityId?: number;
  hrZoneProfileUsed: string;
  unrecordedSeconds: number;
  window: {
    startOffsetSeconds: number;
    endOffsetSeconds: number;
    durationSeconds: number;
  };
  metrics: ActivityWindowMetrics;
  timeInHrZones: HrZoneStat[];
  segments: ActivityWindowSegment[];
}
