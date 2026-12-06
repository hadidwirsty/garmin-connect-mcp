/**
 * Barrel re-export untuk seluruh modul analitik performa lari FIT.
 */

export { compareActivities } from "./comparison.js";
export {
  calculateAerobicDecoupling,
  calculateAerobicDecouplingFromSplits,
  calculateAerobicDecouplingFromStream,
  extractActivitySplits,
} from "./decoupling.js";
export { formatDuration, formatPaceFromSpeed } from "./formatters.js";
export { normalizeHeartRateZones } from "./hr-zones.js";
export { findPersonalRecords } from "./personal-records.js";
export {
  CONVENTIONAL_MAX_MISSING_HR_RATIO,
  CONVENTIONAL_MAX_SAMPLE_GAP_SECONDS,
  CONVENTIONAL_MAX_SPEED_CV,
  CONVENTIONAL_MIN_MOVING_DURATION_SECONDS,
  CONVENTIONAL_STOPPED_SPEED_THRESHOLD_MPS,
} from "./shared.js";
export { analyzeActivityWindow } from "./window-analysis.js";

export type { ActivitySplitInput, DecouplingStreamOptions } from "./decoupling.js";
export type { NormalizedHrZone, NormalizedHrZonesResult } from "./hr-zones.js";
export type { ActivityRawInput } from "./shared.js";
export type { ActivityWindowOptions } from "./window-analysis.js";
