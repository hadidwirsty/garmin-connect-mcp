/**
 * Modul autentikasi dan siklus hidup token untuk Garmin Connect Personal API.
 * Menangani pertukaran API Key menjadi Bearer Token (24 jam) dengan auto-refresh.
 */

import { Buffer } from "node:buffer";
import fs from "node:fs";
import path from "node:path";

import { config } from "../config.js";

import type { GarminTokenResponse } from "../types/garmin-api.js";

export interface ICacheStorage {
  read(): string | null;
  write(content: string): void;
  clear(): void;
}

export class FileCacheStorage implements ICacheStorage {
  private filePath: string;

  constructor(filePath: string) {
    this.filePath = path.resolve(filePath);
  }

  read(): string | null {
    try {
      if (fs.existsSync(this.filePath)) {
        return fs.readFileSync(this.filePath, "utf-8");
      }
    } catch {
      // Abaikan kegagalan baca cache lokal
    }
    return null;
  }

  write(content: string): void {
    try {
      fs.writeFileSync(this.filePath, content, "utf-8");
    } catch {
      // Abaikan kegagalan tulis cache lokal
    }
  }

  clear(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        fs.unlinkSync(this.filePath);
      }
    } catch {
      // Abaikan kegagalan hapus cache lokal
    }
  }
}

export interface CachedTokenData {
  token: string;
  expiresAt: number; // Unix epoch ms
}

export interface GarminAuthOptions {
  apiKey?: string;
  tokenEndpoint?: string;
  fetchFn?: typeof fetch;
  storage?: ICacheStorage;
  cacheFilePath?: string;
}

export function maskSecret(secret: string): string {
  if (!secret) return "[EMPTY]";
  if (secret.length <= 8) return "*****";
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

export class GarminAuthManager {
  private apiKey: string;
  private tokenEndpoint: string;
  private fetchFn: typeof fetch;
  private storage: ICacheStorage;
  private memoryCache: CachedTokenData | null = null;
  private static readonly REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 menit sebelum expired

  constructor(options: GarminAuthOptions = {}) {
    this.apiKey = options.apiKey ?? config.apiKey;
    this.tokenEndpoint = options.tokenEndpoint ?? config.tokenEndpoint;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.storage =
      options.storage ??
      new FileCacheStorage(options.cacheFilePath ?? config.cacheFilePath);
  }

  private loadFromStorage(): CachedTokenData | null {
    const raw = this.storage.read();
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw) as CachedTokenData;
      if (parsed && typeof parsed.token === "string" && typeof parsed.expiresAt === "number") {
        return parsed;
      }
    } catch {
      this.storage.clear();
    }
    return null;
  }

  private saveToStorage(data: CachedTokenData): void {
    this.memoryCache = data;
    this.storage.write(JSON.stringify(data));
  }

  public invalidateToken(): void {
    this.memoryCache = null;
    this.storage.clear();
  }

  public async getAccessToken(): Promise<string> {
    if (!this.apiKey) {
      throw new Error(
        "GARMIN_PERSONAL_API_KEY belum diset. Konfigurasikan lewat .env atau argumen constructor.",
      );
    }

    const now = Date.now();

    // 1. Cek memory cache
    if (this.memoryCache && this.memoryCache.expiresAt - now > GarminAuthManager.REFRESH_BUFFER_MS) {
      return this.memoryCache.token;
    }

    // 2. Cek file storage cache
    const stored = this.loadFromStorage();
    if (stored && stored.expiresAt - now > GarminAuthManager.REFRESH_BUFFER_MS) {
      this.memoryCache = stored;
      return stored.token;
    }

    // 3. Token kosong atau hampir habis -> lakukan exchange baru ke Garmin API
    const response = await this.fetchFn(this.tokenEndpoint, {
      method: "POST",
      headers: {
        Authorization: `ApiKey ${this.apiKey}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Garmin token exchange gagal (status: ${response.status} ${response.statusText}): ${errorText}`,
      );
    }

    const contentType = response.headers?.get?.("content-type") ?? "";
    let accessToken = "";
    let expiresInMs = 86400 * 1000;

    if (contentType.includes("json")) {
      const tokenData = (await response.json()) as GarminTokenResponse;
      accessToken = tokenData?.access_token ?? "";
      if (tokenData?.expires_in) {
        expiresInMs = tokenData.expires_in * 1000;
      }
    } else if (typeof response.text === "function") {
      // Garmin API mengembalikan plain text JWT
      const rawText = (await response.text()).trim();
      // Bisa berupa raw JWT string atau JSON string
      if (rawText.startsWith("{")) {
        try {
          const parsed = JSON.parse(rawText) as GarminTokenResponse;
          accessToken = parsed.access_token ?? "";
          if (parsed.expires_in) expiresInMs = parsed.expires_in * 1000;
        } catch {
          accessToken = rawText;
        }
      } else {
        accessToken = rawText;
      }
    } else if (typeof response.json === "function") {
      const tokenData = (await response.json()) as GarminTokenResponse;
      accessToken = tokenData?.access_token ?? "";
      if (tokenData?.expires_in) {
        expiresInMs = tokenData.expires_in * 1000;
      }
    }

    if (!accessToken) {
      throw new Error("Respons token Garmin tidak valid atau kosong.");
    }

    // Jika token adalah JWT, ekstrak exp claim jika ada
    if (accessToken.includes(".")) {
      try {
        const parts = accessToken.split(".");
        if (parts.length >= 2) {
          const payloadJson = Buffer.from(parts[1], "base64url").toString("utf-8");
          const payload = JSON.parse(payloadJson) as { exp?: number; iat?: number };
          if (payload.exp) {
            const expMs = payload.exp * 1000;
            if (expMs > now) {
              expiresInMs = expMs - now;
            }
          }
        }
      } catch {
        // Gunakan default 86400 detik jika parsing JWT gagal
      }
    }

    const expiresAt = now + expiresInMs;

    this.saveToStorage({
      token: accessToken,
      expiresAt,
    });

    return accessToken;
  }
}
