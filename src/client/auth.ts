/**
 * Modul autentikasi dan siklus hidup token untuk Garmin Connect Personal API.
 * Menangani pertukaran API Key menjadi Bearer Token (24 jam) dengan auto-refresh.
 */

import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

import { config } from "../config.js";

import type { GarminTokenResponse } from "../types/garmin-api.js";
import type { GarminErrorCode } from "../types/mcp.js";

export class GarminAuthError extends Error {
  public readonly errorCode: GarminErrorCode;
  public readonly statusCode?: number;

  constructor(errorCode: GarminErrorCode, message: string, statusCode?: number) {
    super(message);
    this.name = "GarminAuthError";
    this.errorCode = errorCode;
    this.statusCode = statusCode;
  }
}

export const DEFAULT_AUTH_TIMEOUT_MS = 30000;
export const MAX_ERROR_BODY_LENGTH = 300;

export function sanitizeMessage(
  message: string,
  ...secrets: (string | undefined)[]
): string {
  let cleaned = message;
  for (const secret of secrets) {
    if (secret && typeof secret === "string" && secret.trim().length > 3) {
      cleaned = cleaned.replaceAll(secret, "[REDACTED]");
    }
  }
  return cleaned;
}

export function truncateSanitizedBody(
  body: string,
  maxLength = MAX_ERROR_BODY_LENGTH,
  ...secrets: (string | undefined)[]
): string {
  const withoutControlChars = body.replace(/[\u0000-\u001F\u007F]+/g, " ").trim();
  const sanitized = sanitizeMessage(withoutControlChars, ...secrets);
  if (sanitized.length <= maxLength) {
    return sanitized;
  }
  return `${sanitized.slice(0, Math.max(0, maxLength - 3))}...`;
}

export interface ICacheStorage {
  read(): string | null;
  write(content: string): void;
  clear(): void;
}

export class FileCacheStorage implements ICacheStorage {
  private filePath: string;

  constructor(filePath: string) {
    const resolved = path.resolve(filePath);
    if (!resolved.toLowerCase().endsWith(".json")) {
      throw new Error("Path cache token harus berakhiran .json.");
    }
    this.filePath = resolved;
  }

  private assertNotSymlink(targetPath: string): void {
    try {
      if (fs.lstatSync(targetPath).isSymbolicLink()) {
        throw new Error("Path cache token tidak boleh berupa symlink.");
      }
    } catch (error: unknown) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }
  }

  read(): string | null {
    this.assertNotSymlink(this.filePath);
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
    this.assertNotSymlink(this.filePath);
    const dir = path.dirname(this.filePath);
    const base = path.basename(this.filePath);
    const tempPath = path.join(dir, `.${base}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      fs.writeFileSync(tempPath, content, { encoding: "utf-8", mode: 0o600, flag: "wx" });
      fs.chmodSync(tempPath, 0o600);
      fs.renameSync(tempPath, this.filePath);
      fs.chmodSync(this.filePath, 0o600);
    } catch {
      try {
        if (fs.existsSync(tempPath)) {
          fs.unlinkSync(tempPath);
        }
      } catch {
        // Abaikan kegagalan pembersihan file temp
      }
    }
  }

  clear(): void {
    this.assertNotSymlink(this.filePath);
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
  timeoutMs?: number;
}

export function maskSecret(secret: string): string {
  if (!secret) return "[EMPTY]";
  if (secret.length < 16) return "*****";
  return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

export class GarminAuthManager {
  private apiKey: string;
  private tokenEndpoint: string;
  private fetchFn: typeof fetch;
  private storage: ICacheStorage;
  private timeoutMs: number;
  private memoryCache: CachedTokenData | null = null;
  private inFlightTokenPromise: Promise<string> | null = null;
  private static readonly REFRESH_BUFFER_MS = 5 * 60 * 1000; // 5 menit sebelum expired

  constructor(options: GarminAuthOptions = {}) {
    this.apiKey = options.apiKey ?? config.apiKey;
    this.tokenEndpoint = options.tokenEndpoint ?? config.tokenEndpoint;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.storage =
      options.storage ??
      new FileCacheStorage(options.cacheFilePath ?? config.cacheFilePath);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_AUTH_TIMEOUT_MS;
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
    this.inFlightTokenPromise = null;
    this.storage.clear();
  }

  public getApiKey(): string {
    return this.apiKey;
  }

  public async getAccessToken(): Promise<string> {
    if (!this.apiKey) {
      throw new GarminAuthError(
        "AUTH_KEY_REJECTED",
        "GARMIN_PERSONAL_API_KEY belum diset. Konfigurasikan lewat .env atau argumen constructor. / GARMIN_PERSONAL_API_KEY is not configured.",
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

    // 3. Deduplikasi panggilan token exchange konkuren (single-flight)
    if (this.inFlightTokenPromise) {
      return this.inFlightTokenPromise;
    }

    const exchangePromise = this.performTokenExchange(now).finally(() => {
      if (this.inFlightTokenPromise === exchangePromise) {
        this.inFlightTokenPromise = null;
      }
    });
    this.inFlightTokenPromise = exchangePromise;
    return exchangePromise;
  }

  private async performTokenExchange(now: number): Promise<string> {
    const executeExchange = async () => {
      return this.fetchFn(this.tokenEndpoint, {
        method: "POST",
        headers: {
          Authorization: `ApiKey ${this.apiKey}`,
        },
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    };

    let response: Response;
    try {
      response = await executeExchange();
      // Retry sekali bila status 5xx
      if (response.status >= 500 && response.status < 600) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        response = await executeExchange();
      }
    } catch (netErr: unknown) {
      // Retry sekali bila terjadi kesalahan jaringan sementara
      try {
        await new Promise((resolve) => setTimeout(resolve, 300));
        response = await executeExchange();
      } catch (retryErr: unknown) {
        const msg = retryErr instanceof Error ? retryErr.message : String(retryErr);
        throw new GarminAuthError(
          "NETWORK_ERROR",
          sanitizeMessage(
            `Koneksi jaringan gagal saat token exchange: ${msg} / Network error during token exchange: ${msg}`,
            this.apiKey,
          ),
        );
      }
    }

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      const sanitizedBody = truncateSanitizedBody(
        errorText,
        MAX_ERROR_BODY_LENGTH,
        this.apiKey,
      );

      // 401 atau 403: API Key ditolak / salah / dicabut -> JANGAN RETRY
      if (response.status === 401 || response.status === 403) {
        throw new GarminAuthError(
          "AUTH_KEY_REJECTED",
          "API Key Garmin Connect ditolak (kedaluwarsa, dicabut, atau salah). Silakan buat API key baru di https://developer.garmin.com/gc-developer-program/personal/ dan perbarui nilai GARMIN_PERSONAL_API_KEY di lingkungan Anda. / Garmin Connect API Key rejected (expired, revoked, or invalid). Please generate a new API key at https://developer.garmin.com/gc-developer-program/personal/ and update your GARMIN_PERSONAL_API_KEY environment variable.",
          response.status,
        );
      }

      if (response.status === 429) {
        const retryAfter = response.headers?.get?.("Retry-After");
        const retryInfoId = retryAfter
          ? ` Silakan coba lagi setelah ${retryAfter} detik.`
          : ` Silakan coba lagi beberapa saat kemudian.`;
        const retryInfoEn = retryAfter
          ? ` Please retry after ${retryAfter} seconds.`
          : ` Please try again later.`;
        throw new GarminAuthError(
          "RATE_LIMITED",
          `Batas laju permintaan terlampaui saat token exchange (HTTP 429).${retryInfoId} / Rate limit exceeded during token exchange (HTTP 429).${retryInfoEn}`,
          429,
        );
      }

      if (response.status >= 500) {
        throw new GarminAuthError(
          "UPSTREAM_ERROR",
          `Terjadi kesalahan server Garmin saat token exchange (HTTP ${response.status}). Silakan coba beberapa saat lagi. / Internal server error during token exchange (HTTP ${response.status}). Please try again later.`,
          response.status,
        );
      }

      throw new GarminAuthError(
        "BAD_REQUEST",
        `Token exchange gagal (HTTP ${response.status}): ${sanitizedBody || response.statusText} / Token exchange failed (HTTP ${response.status}): ${sanitizedBody || response.statusText}`,
        response.status,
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
      throw new GarminAuthError(
        "UPSTREAM_ERROR",
        "Respons token Garmin tidak valid atau kosong.",
      );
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
