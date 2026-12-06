/**
 * Konstanta endpoint resmi Garmin Connect Personal API (OpenAPI 3.0.1).
 * Sumber kebenaran tunggal untuk rute endpoint di client dan registry tool MCP.
 */

export const GARMIN_ENDPOINTS = {
  // Activity Service
  ACTIVITY_DETAILS: "/activity-service/activity/{activityId}",
  ACTIVITY_WORKOUTS: "/activity-service/activity/{activityId}/workouts",
  ACTIVITIES_SEARCH: "/activitylist-service/activities/search/activities",
  ACTIVITY_FIT_DOWNLOAD: "/download-service/files/activity/{activityId}",

  // Biometrics & Health
  HEART_RATE_ZONES: "/biometric-service/heartRateZones/v2",
  FITNESS_AGE: "/fitnessage-service/fitnessage/v2/{calendarDate}",
  HRV_DAILY: "/hrv-service/hrv/{calendarDate}",
  HRV_RANGE: "/hrv-service/hrv/daily/{fromDate}/{toDate}",
  SLEEP_DAILY: "/sleep-service/sleep/dailySleep",
  SLEEP_SUMMARIES_RANGE: "/sleep-service/sleep/dailySleepSummariesByDate",
  USER_PROFILE: "/userprofile-service/userprofile/settings",
  DAILY_SUMMARY: "/usersummary-service/usersummary/daily",
  STRESS_RANGE: "/usersummary-service/stats/stress/daily/{startDate}/{endDate}",
  WEIGHT_RANGE: "/weight-service/weight/range/{startDate}/{endDate}",
  BODY_BATTERY: "/wellness-service/wellness/bodyBattery/reports/daily",
  SPO2_DAILY: "/wellness-service/wellness/daily/spo2acclimation/{calendarDate}",
  DAILY_HEART_RATE: "/wellness-service/wellness/dailyHeartRate",

  // Endpoints di OpenAPI yang masuk dalam Known Gaps / Allowlist
  STEPS_RANGE: "/usersummary-service/stats/steps/daily/{startDate}/{endDate}",
  DAILY_SUMMARIES_V2: "/usersummary-service/v2/dailysummaries",
  WELLNESS_ACTIVITIES_RANGE: "/wellnessactivity-service/activity/summary/range/{fromDate}/{untilDate}",
  HYDRATION_RANGE: "/usersummary-service/stats/hydration/daily/{startDate}/{endDate}",
  FOOD_LOGS: "/nutrition-service/food/logs/{date}",
  WEIGHT_ALL: "/weight-service/weight/all/{startDate}/{endDate}",
  WEIGHT_GOAL: "/goal-service/goal/user/effective/weightgoal/{startDate}/{endDate}",
  MENSTRUAL_SUMMARY: "/periodichealth-service/menstrualcycle/summary/{calendarDate}",
  MENSTRUAL_DAYVIEW: "/periodichealth-service/menstrualcycle/dayview/{calendarDate}",
} as const;

export type GarminEndpoint = (typeof GARMIN_ENDPOINTS)[keyof typeof GARMIN_ENDPOINTS];

/**
 * Membangun URL path dengan menyuntikkan parameter template seperti {activityId} atau {calendarDate}.
 */
export function buildEndpoint(
  template: string,
  params: Record<string, string | number>,
): string {
  let endpoint = template;
  for (const [key, val] of Object.entries(params)) {
    endpoint = endpoint.replace(`{${key}}`, encodeURIComponent(String(val)));
  }
  return endpoint;
}
