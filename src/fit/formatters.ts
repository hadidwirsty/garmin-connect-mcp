/**
 * Utilitas pemformatan durasi dan pace lari bersama untuk modul analitik & downsampler FIT.
 */

/**
 * Format detik ke representasi MM:SS atau HH:MM:SS dengan pembulatan total detik terlebih dahulu.
 */
export function formatDuration(totalSeconds: number): string {
  if (!totalSeconds || isNaN(totalSeconds) || totalSeconds <= 0) return "00:00";
  const s = Math.round(totalSeconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;

  if (hrs > 0) {
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/**
 * Format kecepatan (m/s) ke pace lari (MM:SS /km), mengembalikan "-" bila tidak valid.
 */
export function formatPaceFromSpeed(metersPerSecond?: number): string {
  if (!metersPerSecond || metersPerSecond <= 0) return "-";
  const secondsPerKm = 1000 / metersPerSecond;
  return `${formatDuration(secondsPerKm)} /km`;
}
