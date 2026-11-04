/**
 * Mock & Sandbox Client untuk pengujian lokal tanpa kunci API aktif.
 * Mengembalikan data biometrik realistis untuk simulasi pengujian atlet Garmin.
 */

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
import type { ApiResult } from "../types/mcp.js";

export class MockGarminClient {
  public get isSandboxMode(): boolean {
    return true;
  }

  public async getDailySummary(date: string): Promise<ApiResult<GarminDailySummary>> {
    return {
      data: {
        calendarDate: date,
        userProfileId: 108234,
        totalSteps: 11450,
        dailyStepGoal: 10000,
        totalKilocalories: 2420,
        activeKilocalories: 680,
        bmrKilocalories: 1740,
        totalDistanceMeters: 9240,
        restingHeartRate: 48,
        minHeartRate: 44,
        maxHeartRate: 172,
        averageStressLevel: 24,
        maxStressLevel: 78,
        stressDurationInSeconds: 7200,
        restStressDurationInSeconds: 38400,
        lowStressDurationInSeconds: 14400,
        mediumStressDurationInSeconds: 5400,
        highStressDurationInSeconds: 1800,
        moderateIntensityDurationInSeconds: 1200,
        vigorousIntensityDurationInSeconds: 2700,
      },
    };
  }

  public async getBodyBattery(
    startDate: string,
    _endDate: string,
    _chunks?: number,
  ): Promise<ApiResult<GarminBodyBatteryReports>> {
    return {
      data: [
        {
          date: startDate,
          charged: 68,
          drained: 56,
          startTimestampGMT: `${startDate}T00:00:00.0`,
          endTimestampGMT: `${startDate}T23:59:59.0`,
          bodyBatteryValuesArray: [
            [Date.parse(`${startDate}T00:00:00Z`), 45],
            [Date.parse(`${startDate}T06:00:00Z`), 92],
            [Date.parse(`${startDate}T12:00:00Z`), 76],
            [Date.parse(`${startDate}T18:00:00Z`), 58],
            [Date.parse(`${startDate}T23:59:59Z`), 36],
          ],
        },
      ],
    };
  }

  public async getSleep(date: string): Promise<ApiResult<GarminDailySleep>> {
    return {
      data: {
        dailySleepDTO: {
          calendarDate: date,
          sleepTimeSeconds: 27720, // 7 jam 42 menit
          deepSleepSeconds: 5100, // 85 menit
          lightSleepSeconds: 15120, // 252 menit
          remSleepSeconds: 6300, // 105 menit
          awakeSleepSeconds: 1200, // 20 menit
          unmeasurableSleepSeconds: 0,
          sleepScores: {
            overall: { value: 88, qualifierKey: "EXCELLENT" },
            recovery: { value: 90, qualifierKey: "EXCELLENT" },
            quality: { value: 85, qualifierKey: "GOOD" },
            deepPercentage: { value: 18, qualifierKey: "OPTIMAL" },
            lightPercentage: { value: 55, qualifierKey: "NORMAL" },
            remPercentage: { value: 23, qualifierKey: "OPTIMAL" },
          },
          sleepNeed: {
            baseline: 480,
            actual: 462,
            feedback: "Tidur malam Anda sangat mendukung pemulihan fisiologis.",
          },
        },
        restingHeartRate: 48,
      },
    };
  }

  public async getHrv(date: string): Promise<ApiResult<GarminHrvData>> {
    return {
      data: {
        userProfileId: 108234,
        hrvSummary: {
          calendarDate: date,
          weeklyAvg: 66,
          lastNightAvg: 68,
          lastNight5MinHigh: 84,
          baseline: {
            lowBalanced: 60,
            highBalanced: 74,
          },
          status: "BALANCED",
          feedbackPhrase: "Status HRV Anda seimbang, menandakan adaptasi pemulihan yang sangat baik.",
        },
        hrvReadings: [
          { hrvValue: 64, readingTimeGmt: `${date}T00:30:00.0` },
          { hrvValue: 67, readingTimeGmt: `${date}T02:00:00.0` },
          { hrvValue: 71, readingTimeGmt: `${date}T04:00:00.0` },
          { hrvValue: 69, readingTimeGmt: `${date}T06:00:00.0` },
        ],
      },
    };
  }

  public async getHeartRateZones(): Promise<ApiResult<GarminHeartRateZone[]>> {
    return {
      data: [
        { zoneNumber: 1, zoneLowBoundary: 110, zoneName: "Warm Up / Easy" },
        { zoneNumber: 2, zoneLowBoundary: 133, zoneName: "Aerobic / Norwegian Base" },
        { zoneNumber: 3, zoneLowBoundary: 149, zoneName: "Tempo / AeT" },
        { zoneNumber: 4, zoneLowBoundary: 163, zoneName: "Threshold / Sub-LT2" },
        { zoneNumber: 5, zoneLowBoundary: 175, zoneName: "Anaerobic / VO2 Max" },
      ],
    };
  }

  public async searchActivities(): Promise<ApiResult<GarminActivitySummary[]>> {
    return {
      data: [
        {
          activityId: 1789234501,
          activityName: "Morning Threshold Run (Norwegian Singles)",
          startTimeLocal: "2026-10-25 06:15:00",
          startTimeGMT: "2026-10-24 23:15:00",
          activityType: { typeId: 1, typeKey: "running" },
          distance: 10250, // 10.25 km
          duration: 3045, // 50 menit 45 detik
          elapsedDuration: 3120,
          movingDuration: 3040,
          elevationGain: 42,
          elevationLoss: 38,
          averageSpeed: 3.366, // ~4:57 min/km
          maxSpeed: 4.25,
          averageHR: 154,
          maxHR: 172,
          averageRunningCadenceInStepsPerMinute: 178,
          maxRunningCadenceInStepsPerMinute: 186,
          calories: 685,
          steps: 9020,
          avgPower: 268,
          maxPower: 335,
        },
      ],
    };
  }

  public async getActivityDetails(activityId: number): Promise<ApiResult<GarminActivitySummary>> {
    return {
      data: {
        activityId,
        activityName: "Morning Threshold Run (Norwegian Singles)",
        startTimeLocal: "2026-10-25 06:15:00",
        startTimeGMT: "2026-10-24 23:15:00",
        activityType: { typeId: 1, typeKey: "running" },
        distance: 10250,
        duration: 3045,
        elapsedDuration: 3120,
        elevationGain: 42,
        elevationLoss: 38,
        averageSpeed: 3.366,
        maxSpeed: 4.25,
        averageHR: 154,
        maxHR: 172,
        averageRunningCadenceInStepsPerMinute: 178,
        maxRunningCadenceInStepsPerMinute: 186,
        calories: 685,
        steps: 9020,
        avgPower: 268,
        maxPower: 335,
        splitSummaries: [
          {
            splitType: "RWD_KM_SPLIT",
            noOfSplits: 10,
            distance: 1000,
            duration: 305,
            averageSpeed: 3.28,
            averageHR: 146,
            maxHR: 152,
            averageRunningCadenceInStepsPerMinute: 176,
          },
          {
            splitType: "RWD_KM_SPLIT",
            noOfSplits: 10,
            distance: 1000,
            duration: 298,
            averageSpeed: 3.35,
            averageHR: 153,
            maxHR: 159,
            averageRunningCadenceInStepsPerMinute: 178,
          },
        ],
      },
    };
  }

  public async downloadActivityFit(_activityId: number): Promise<ApiResult<ArrayBuffer>> {
    // Return sample buffer
    const buffer = new Uint8Array([14, 0, 0, 0, 46, 70, 73, 84, 0, 0, 0, 0, 0, 0]).buffer;
    return { data: buffer };
  }

  public async getFitnessAge(date: string): Promise<ApiResult<GarminFitnessAge>> {
    return {
      data: {
        calendarDate: date,
        chronologicalAge: 28,
        fitnessAge: 21.5,
        achievableFitnessAge: 20.0,
        components: {
          bmi: 21.2,
          restingHeartRate: 48,
          vigorousDaysPerWeek: 4,
        },
      },
    };
  }

  public async getUserProfile(): Promise<ApiResult<GarminUserProfileSettings>> {
    return {
      data: {
        displayName: "Athlete",
        preferredLocale: "en_US",
        measurementSystem: "METRIC",
      },
    };
  }

  public async getDailyHeartRateIntraday(date: string): Promise<ApiResult<GarminDailyHeartRate>> {
    return {
      data: {
        calendarDate: date,
        restingHeartRate: 48,
        minHeartRate: 44,
        maxHeartRate: 172,
        heartRateValues: [
          [Date.parse(`${date}T00:00:00Z`), 52],
          [Date.parse(`${date}T06:00:00Z`), 48],
          [Date.parse(`${date}T12:00:00Z`), 72],
          [Date.parse(`${date}T18:00:00Z`), 65],
        ],
      },
    };
  }

  public async getSpo2(date: string): Promise<ApiResult<GarminSpo2Data>> {
    return {
      data: {
        calendarDate: date,
        averageSpO2: 98,
        lowestSpO2: 95,
      },
    };
  }

  public async getSleepSummariesRange(
    startDate: string,
    endDate: string,
  ): Promise<ApiResult<GarminSleepSummaryItem[]>> {
    return {
      data: [
        { calendarDate: startDate, durationInSeconds: 27720, overallScore: 88 },
        { calendarDate: endDate, durationInSeconds: 28200, overallScore: 85 },
      ],
    };
  }

  public async getHrvRange(_fromDate: string, _toDate: string): Promise<ApiResult<GarminHrvRangeData>> {
    return {
      data: {
        hrvSummaries: [
          { calendarDate: "2026-10-24", lastNightAvg: 66, status: "BALANCED" },
          { calendarDate: "2026-10-25", lastNightAvg: 59, status: "UNBALANCED" },
        ],
      },
    };
  }

  public async getStressRange(
    _startDate: string,
    _endDate: string,
  ): Promise<ApiResult<GarminStressRangeItem[]>> {
    return {
      data: [
        { calendarDate: "2026-10-24", averageStressLevel: 22 },
        { calendarDate: "2026-10-25", averageStressLevel: 26 },
      ],
    };
  }

  public async getWeightRange(
    _startDate: string,
    _endDate: string,
  ): Promise<ApiResult<GarminWeightRangeData>> {
    return {
      data: {
        dailyWeightSummaries: [
          { calendarDate: "2026-10-25", weight: 64500, bmi: 21.4 },
        ],
      },
    };
  }

  public async getActivityWorkouts(activityId: number): Promise<ApiResult<GarminWorkoutSummary[]>> {
    return {
      data: [
        { activityId, workoutName: "Sub-Threshold 5x6min", sportType: "RUNNING" },
      ],
    };
  }

  public async getStepsRange(
    startDate: string,
    _endDate: string,
  ): Promise<ApiResult<GarminStepsDailyStat[]>> {
    return {
      data: [
        { calendarDate: startDate, totalSteps: 11450, totalDistance: 9240, stepGoal: 10000 },
      ],
    };
  }

  public async getHydrationRange(
    startDate: string,
    _endDate: string,
  ): Promise<ApiResult<GarminDailyHydration[]>> {
    return {
      data: [
        {
          calendarDate: startDate,
          valueInML: 2500,
          goalInML: 2400,
          sweatLossInML: 600,
          activityIntakeInML: 500,
        },
      ],
    };
  }

  public async getDailySummariesV2(
    startDate: string,
    _endDate: string,
  ): Promise<ApiResult<GarminDailySummariesV2Response>> {
    return {
      data: {
        data: [
          {
            uuid: "mock-v2-uuid-1",
            calendarDate: startDate,
            movement: { totalSteps: 11450, stepGoal: 10000, totalDistanceMeters: 9240 },
            calories: { totalKilocalories: 2420, activeKilocalories: 680, bmrKilocalories: 1740 },
            heartRate: { restingHeartRate: 48, minHeartRate: 44, maxHeartRate: 172 },
            stress: { averageStressLevel: 24, maxStressLevel: 78 },
            bodyBattery: { chargedValue: 68, drainedValue: 56 },
          },
        ],
      },
    };
  }

  public async getWellnessActivitiesRange(
    fromDate: string,
    _untilDate: string,
  ): Promise<ApiResult<GarminWellnessActivitySummary[]>> {
    return {
      data: [
        {
          activityUuid: "mock-wellness-uuid-1",
          calendarDate: fromDate,
          activityName: "Morning Walk",
          wellnessActivityType: "HEALTH_MONITORING",
          durationInMilliseconds: 1800000,
        },
      ],
    };
  }
}
