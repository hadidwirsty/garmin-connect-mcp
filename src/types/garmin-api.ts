/**
 * Definisi tipe data respons API resmi Garmin Connect Personal API (OpenAPI 3.0.1).
 */

export interface GarminTokenResponse {
  access_token: string;
  token_type: string;
  expires_in: number;
  scope?: string;
}

export interface GarminDailySummary {
  userProfileId?: number;
  calendarDate?: string;
  totalKilocalories?: number;
  activeKilocalories?: number;
  bmrKilocalories?: number;
  totalSteps?: number;
  dailyStepGoal?: number;
  totalDistanceMeters?: number;
  restingHeartRate?: number;
  minHeartRate?: number;
  maxHeartRate?: number;
  averageStressLevel?: number;
  maxStressLevel?: number;
  stressDurationInSeconds?: number;
  restStressDurationInSeconds?: number;
  activityStressDurationInSeconds?: number;
  lowStressDurationInSeconds?: number;
  mediumStressDurationInSeconds?: number;
  highStressDurationInSeconds?: number;
  moderateIntensityDurationInSeconds?: number;
  vigorousIntensityDurationInSeconds?: number;
}

export interface GarminBodyBatteryReportItem {
  date: string;
  charged: number;
  drained: number;
  startTimestampGMT?: string;
  endTimestampGMT?: string;
  bodyBatteryValuesArray?: [number, number][]; // [timestampEpochMs, batteryLevel]
}

export type GarminBodyBatteryReports = GarminBodyBatteryReportItem[];

export interface GarminSleepStageDuration {
  deepSleepSeconds?: number;
  lightSleepSeconds?: number;
  remSleepSeconds?: number;
  awakeSleepSeconds?: number;
  unmeasurableSleepSeconds?: number;
}

export interface GarminDailySleepDTO extends GarminSleepStageDuration {
  id?: number;
  calendarDate: string;
  sleepTimeSeconds?: number;
  napTimeSeconds?: number;
  sleepStartTimestampGMT?: number;
  sleepEndTimestampGMT?: number;
  sleepScores?: {
    overall?: {
      value?: number;
      qualifierKey?: string;
    };
    quality?: {
      value?: number;
      qualifierKey?: string;
    };
    recovery?: {
      value?: number;
      qualifierKey?: string;
    };
    deepPercentage?: {
      value?: number;
      qualifierKey?: string;
    };
    lightPercentage?: {
      value?: number;
      qualifierKey?: string;
    };
    remPercentage?: {
      value?: number;
      qualifierKey?: string;
    };
    remDuration?: {
      value?: number;
      qualifierKey?: string;
    };
    awakeCount?: {
      value?: number;
      qualifierKey?: string;
    };
  };
  sleepNeed?: {
    baseline?: number;
    actual?: number;
    feedback?: string;
  };
}

export interface GarminDailySleep {
  dailySleepDTO?: GarminDailySleepDTO;
  sleepMovement?: Array<{
    startGMT: string;
    endGMT: string;
    activityLevel: number;
  }>;
  restingHeartRate?: number;
}

export interface GarminHrvSummary {
  calendarDate: string;
  weeklyAvg?: number;
  lastNightAvg?: number;
  lastNight5MinHigh?: number;
  baseline?: {
    lowBalanced?: number;
    highBalanced?: number;
    balancedLow?: number;
    balancedUpper?: number;
  };
  status?: "BALANCED" | "UNBALANCED" | "LOW" | "POOR" | "NONE" | string;
  feedbackPhrase?: string;
  createTimeStamp?: string;
}

export interface GarminHrvData {
  userProfileId?: number;
  hrvSummary?: GarminHrvSummary;
  hrvReadings?: Array<{
    hrvValue: number;
    readingTimeGmt: string;
  }>;
}

export interface GarminHeartRateZone {
  zoneNumber: number;
  secsInZone?: number;
  zoneLowBoundary: number;
  zoneName?: string;
}

export interface GarminActivityType {
  typeId: number;
  typeKey: string;
  parentTypeId?: number;
}

export interface GarminActivitySummary {
  activityId: number;
  activityName: string;
  description?: string;
  startTimeLocal: string;
  startTimeGMT: string;
  activityType: GarminActivityType;
  eventType?: {
    typeId: number;
    typeKey: string;
  };
  distance: number;
  duration: number;
  elapsedDuration: number;
  movingDuration?: number;
  elevationGain?: number;
  elevationLoss?: number;
  averageSpeed?: number;
  maxSpeed?: number;
  averageHR?: number;
  maxHR?: number;
  averageRunningCadenceInStepsPerMinute?: number;
  maxRunningCadenceInStepsPerMinute?: number;
  calories?: number;
  steps?: number;
  avgPower?: number;
  maxPower?: number;
  splitSummaries?: Array<{
    distance?: number;
    duration?: number;
    movingDuration?: number;
    elevationGain?: number;
    averageSpeed?: number;
    averageHR?: number;
    maxHR?: number;
    calories?: number;
    averageRunningCadenceInStepsPerMinute?: number;
    splitType?: string;
    noOfSplits?: number;
  }>;
}

export interface GarminFitnessAgeComponents {
  bmi?: number;
  restingHeartRate?: number;
  vigorousDaysPerWeek?: number;
}

export interface GarminFitnessAge {
  calendarDate?: string;
  chronologicalAge: number;
  fitnessAge: number;
  achievableFitnessAge?: number;
  previousFitnessAge?: number;
  components?: GarminFitnessAgeComponents;
}

export interface GarminUserProfileSettings {
  displayName?: string;
  preferredLocale?: string;
  measurementSystem?: string;
  firstDayOfWeek?: string;
  numberFormat?: string;
  [key: string]: unknown;
}

export interface GarminDailyHeartRate {
  userProfilePK?: number;
  calendarDate?: string;
  startTimestampGMT?: string;
  endTimestampGMT?: string;
  restingHeartRate?: number;
  minHeartRate?: number;
  maxHeartRate?: number;
  heartRateValues?: [number, number][]; // [epochMs, bpm]
}

export interface GarminSpo2Data {
  userProfilePK?: number;
  calendarDate?: string;
  averageSpO2?: number;
  lowestSpO2?: number;
  latestSpO2?: number;
  spo2Readings?: Array<{
    epochTimestamp?: number;
    readingTimeGmt?: string;
    spo2?: number;
  }>;
}

export interface GarminSleepSummaryItem {
  calendarDate: string;
  durationInSeconds?: number;
  overallScore?: number;
  sleepTimeSeconds?: number;
  [key: string]: unknown;
}

export interface GarminHrvRangeData {
  userProfilePk?: number;
  hrvSummaries?: GarminHrvSummary[];
}

export interface GarminStressRangeItem {
  calendarDate: string;
  averageStressLevel?: number;
  maxStressLevel?: number;
  stressDurationInSeconds?: number;
  restStressDurationInSeconds?: number;
}

export interface GarminWeightRangeData {
  totalAverage?:
    | number
    | {
        weight?: number;
        bmi?: number;
        bodyFat?: number;
        muscleMass?: number;
        [key: string]: unknown;
      };
  aggregatesAvailable?: boolean;
  aggregatesNote?: string;
  previousDateWeight?: number;
  nextDateWeight?: number;
  dailyWeightSummaries?: Array<{
    calendarDate: string;
    weight?: number;
    bmi?: number;
  }>;
  [key: string]: unknown;
}

export interface GarminWorkoutSummary {
  activityId?: number;
  workoutName?: string;
  sportType?: string;
  [key: string]: unknown;
}

export interface GarminStepsDailyStat {
  calendarDate: string;
  totalSteps?: number;
  totalDistance?: number;
  stepGoal?: number;
  [key: string]: unknown;
}

export interface GarminDailyHydration {
  userId?: number;
  calendarDate: string;
  valueInML?: number;
  goalInML?: number;
  sweatLossInML?: number;
  activityIntakeInML?: number;
  lastEntryTimestampLocal?: string;
  [key: string]: unknown;
}

export interface GarminUserDailySummaryV2 {
  uuid?: string;
  userProfilePk?: number;
  calendarDate: string;
  source?: string;
  includesWellnessData?: boolean;
  includesActivityData?: boolean;
  movement?: {
    steps?: {
      value?: number;
      goal?: number;
      distanceInMeters?: number;
    };
    totalSteps?: number;
    stepGoal?: number;
    totalDistanceMeters?: number;
    [key: string]: unknown;
  };
  calories?: {
    burnedTotal?: number;
    burnedActive?: number;
    burnedResting?: number;
    totalKilocalories?: number;
    activeKilocalories?: number;
    bmrKilocalories?: number;
    [key: string]: unknown;
  };
  heartRate?: {
    restingValue?: number;
    minValue?: number;
    maxValue?: number;
    restingHeartRate?: number;
    minHeartRate?: number;
    maxHeartRate?: number;
    [key: string]: unknown;
  };
  stress?: {
    avgLevel?: number;
    maxLevel?: number;
    qualifier?: string;
    averageStressLevel?: number;
    maxStressLevel?: number;
    [key: string]: unknown;
  };
  bodyBattery?: {
    chargedValue?: number;
    drainedValue?: number;
    minValue?: number;
    maxValue?: number;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export interface GarminDailySummariesV2Response {
  data?: GarminUserDailySummaryV2[];
  [key: string]: unknown;
}

export interface GarminWellnessActivitySummary {
  userProfilePk?: number;
  activityUuid?: string;
  calendarDate?: string;
  activityName?: string;
  wellnessActivityType?: string;
  startTimestampGMT?: string;
  endTimestampGMT?: string;
  startTimestampLocal?: string;
  endTimestampLocal?: string;
  durationInMilliseconds?: number;
  [key: string]: unknown;
}
