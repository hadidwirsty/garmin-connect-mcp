/**
 * Konfigurasi environment untuk Garmin Connect Personal MCP Server.
 */

import fs from "node:fs";
import path from "node:path";
import process from "node:process";

export interface GarminConfig {
  apiKey: string;
  isSandbox: boolean;
  baseUrl: string;
  tokenEndpoint: string;
  cacheFilePath: string;
}

function loadDotEnvFallback(): void {
  try {
    const envPath = path.resolve(process.cwd(), ".env");
    if (fs.existsSync(envPath)) {
      const content = fs.readFileSync(envPath, "utf-8");
      for (const line of content.split("\n")) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith("#") && trimmed.includes("=")) {
          const [key, ...rest] = trimmed.split("=");
          const val = rest.join("=").trim().replace(/^["']|["']$/g, "");
          if (!process.env[key.trim()]) {
            process.env[key.trim()] = val;
          }
        }
      }
    }
  } catch {
    // Abaikan jika .env tidak ada atau tidak dapat dibaca
  }
}

export function loadGarminConfig(): GarminConfig {
  loadDotEnvFallback();

  const apiKey = process.env.GARMIN_PERSONAL_API_KEY ?? "";
  const isSandbox = process.env.GARMIN_SANDBOX === "true";
  const baseUrl = process.env.GARMIN_API_BASE_URL ?? "https://personal.connectapi.garmin.com";
  const tokenEndpoint =
    process.env.GARMIN_TOKEN_ENDPOINT ??
    `${baseUrl}/personalapitoken-service/personal-api/personal-api-key/token`;
  const cacheFilePath =
    process.env.GARMIN_TOKEN_CACHE_PATH ??
    process.env.GARMIN_TOKEN_CACHE_FILE ??
    ".garmin-token-cache.json";

  return {
    apiKey,
    isSandbox,
    baseUrl,
    tokenEndpoint,
    cacheFilePath,
  };
}

export const config: GarminConfig = loadGarminConfig();
