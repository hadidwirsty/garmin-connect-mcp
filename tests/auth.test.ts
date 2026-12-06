import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { FileCacheStorage, GarminAuthManager, maskSecret } from "../src/client/auth.js";
import { loadGarminConfig } from "../src/config.js";

import type { ICacheStorage } from "../src/client/auth.js";

class MemoryStorage implements ICacheStorage {
  private data: string | null = null;
  read(): string | null {
    return this.data;
  }
  write(content: string): void {
    this.data = content;
  }
  clear(): void {
    this.data = null;
  }
}

describe("GarminAuthManager (TDD)", () => {
  it("harus menyamarkan secret dengan aman (masking) tanpa membocorkan token penuh", () => {
    expect(maskSecret("")).toBe("[EMPTY]");
    expect(maskSecret("short")).toBe("*****");
    expect(maskSecret("garmin_secret_key_1234567890")).toBe("garm...7890");
  });

  it("harus menolak request jika API Key kosong", async () => {
    const auth = new GarminAuthManager({ apiKey: "", storage: new MemoryStorage() });
    await expect(auth.getAccessToken()).rejects.toThrow("GARMIN_PERSONAL_API_KEY belum diset");
  });

  it("harus mendukung injeksi custom cacheFilePath tanpa menyentuh cache default", () => {
    const tempPath = path.join(os.tmpdir(), `test-cache-${Date.now()}-${Math.random().toString(36).slice(2)}.json`);
    const auth = new GarminAuthManager({ cacheFilePath: tempPath });
    auth.invalidateToken();
    expect(fs.existsSync(tempPath)).toBe(false);
  });

  it("harus melakukan fetch token exchange baru jika cache kosong", async () => {
    const storage = new MemoryStorage();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/plain" }),
      text: async () => "eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE5MDAwMDAwMDB9.sig",
    });

    const auth = new GarminAuthManager({
      apiKey: "valid_api_key_12345",
      tokenEndpoint: "https://personal.connectapi.garmin.com/token",
      fetchFn: mockFetch as unknown as typeof fetch,
      storage,
    });

    const token = await auth.getAccessToken();

    expect(token).toBe("eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE5MDAwMDAwMDB9.sig");
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledWith(
      "https://personal.connectapi.garmin.com/token",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "ApiKey valid_api_key_12345",
        }),
      }),
    );
    expect(storage.read()).toContain("eyJhbGciOiJSUzI1NiJ9.eyJleHAiOjE5MDAwMDAwMDB9.sig");
  });

  it("harus menggunakan token dari cache jika masih dalam masa berlaku", async () => {
    const storage = new MemoryStorage();
    const futureExpiry = Date.now() + 10 * 60 * 1000; // 10 menit ke depan
    storage.write(
      JSON.stringify({
        token: "cached_token_abc",
        expiresAt: futureExpiry,
      }),
    );

    const mockFetch = vi.fn();
    const auth = new GarminAuthManager({
      apiKey: "valid_api_key_12345",
      fetchFn: mockFetch as unknown as typeof fetch,
      storage,
    });

    const token = await auth.getAccessToken();

    expect(token).toBe("cached_token_abc");
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("harus me-refresh token jika token di cache mendekati masa kedaluwarsa (< 5 menit buffer)", async () => {
    const storage = new MemoryStorage();
    const nearExpiry = Date.now() + 2 * 60 * 1000; // Tinggal 2 menit (< 5 menit)
    storage.write(
      JSON.stringify({
        token: "old_token_expiring_soon",
        expiresAt: nearExpiry,
      }),
    );

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "text/plain" }),
      text: async () => "new_refreshed_token",
    });

    const auth = new GarminAuthManager({
      apiKey: "valid_api_key_12345",
      fetchFn: mockFetch as unknown as typeof fetch,
      storage,
    });

    const token = await auth.getAccessToken();

    expect(token).toBe("new_refreshed_token");
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  describe("Fase 3a: Error Mapping & Retry Policy di GarminAuthManager", () => {
    it("harus melempar AUTH_KEY_REJECTED tanpa retry jika token endpoint merespons 401 atau 403", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        text: async () => "", // body kosong
      });

      const sentinelKey = "sentinel_secret_api_key_999";
      const auth = new GarminAuthManager({
        apiKey: sentinelKey,
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      await expect(auth.getAccessToken()).rejects.toMatchObject({
        errorCode: "AUTH_KEY_REJECTED",
        statusCode: 401,
      });

      // Verifikasi JANGAN RETRY pada 401/403
      expect(mockFetch).toHaveBeenCalledTimes(1);

      // Verifikasi sentinel key TIDAK PERNAH muncul di pesan error
      try {
        await auth.getAccessToken();
      } catch (err: unknown) {
        const msg = (err as Error).message;
        expect(msg).not.toContain(sentinelKey);
        expect(msg).toContain("https://developer.garmin.com/gc-developer-program/personal/");
      }
    });

    it("harus me-retry sekali jika token endpoint mengembalikan 5xx sebelum melempar UPSTREAM_ERROR", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 502,
        statusText: "Bad Gateway",
        text: async () => "Internal server failure",
      });

      const auth = new GarminAuthManager({
        apiKey: "some_key_123",
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      await expect(auth.getAccessToken()).rejects.toMatchObject({
        errorCode: "UPSTREAM_ERROR",
        statusCode: 502,
      });

      // Verifikasi retry dilakukan 1 kali (total 2 panggilan)
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("harus me-retry sekali jika terjadi kesalahan jaringan saat token exchange sebelum melempar NETWORK_ERROR", async () => {
      const mockFetch = vi.fn().mockRejectedValue(new Error("connect ECONNREFUSED 127.0.0.1:443"));

      const auth = new GarminAuthManager({
        apiKey: "some_key_123",
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      await expect(auth.getAccessToken()).rejects.toMatchObject({
        errorCode: "NETWORK_ERROR",
      });

      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("Fase 1: Hardening Konfigurasi HTTPS & FileCacheStorage", () => {
    it("loadGarminConfig harus menolak GARMIN_API_BASE_URL dan GARMIN_TOKEN_ENDPOINT non-HTTPS", () => {
      const prevBaseUrl = process.env.GARMIN_API_BASE_URL;
      const prevTokenEndpoint = process.env.GARMIN_TOKEN_ENDPOINT;

      try {
        process.env.GARMIN_API_BASE_URL = "http://personal.connectapi.garmin.com";
        delete process.env.GARMIN_TOKEN_ENDPOINT;
        expect(() => loadGarminConfig()).toThrow(/HTTPS/i);

        process.env.GARMIN_API_BASE_URL = "https://personal.connectapi.garmin.com";
        process.env.GARMIN_TOKEN_ENDPOINT = "http://personal.connectapi.garmin.com/token";
        expect(() => loadGarminConfig()).toThrow(/HTTPS/i);

        process.env.GARMIN_TOKEN_ENDPOINT = "not-a-valid-url";
        expect(() => loadGarminConfig()).toThrow(/URL/i);
      } finally {
        if (prevBaseUrl === undefined) {
          delete process.env.GARMIN_API_BASE_URL;
        } else {
          process.env.GARMIN_API_BASE_URL = prevBaseUrl;
        }
        if (prevTokenEndpoint === undefined) {
          delete process.env.GARMIN_TOKEN_ENDPOINT;
        } else {
          process.env.GARMIN_TOKEN_ENDPOINT = prevTokenEndpoint;
        }
      }
    });

    it("FileCacheStorage harus menulis file dengan izin 0o600 secara atomik", () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "garmin-cache-perm-"));
      const cachePath = path.join(tempDir, "token-cache.json");

      try {
        const storage = new FileCacheStorage(cachePath);
        storage.write(JSON.stringify({ token: "abc", expiresAt: Date.now() + 60_000 }));

        const mode = fs.statSync(cachePath).mode & 0o777;
        expect(mode).toBe(0o600);
        expect(storage.read()).toContain("abc");
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });

    it("FileCacheStorage harus menolak path non-.json", () => {
      expect(() => new FileCacheStorage("/tmp/token-cache.txt")).toThrow(/\.json/i);
      expect(() => new FileCacheStorage("/tmp/token-cache")).toThrow(/\.json/i);
    });

    it("FileCacheStorage harus menolak path symlink pada read, write, dan clear", () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "garmin-cache-sym-"));
      const targetPath = path.join(tempDir, "real-target.json");
      const linkPath = path.join(tempDir, "symlink-cache.json");
      fs.writeFileSync(targetPath, "{}", "utf-8");
      fs.symlinkSync(targetPath, linkPath);

      try {
        const storage = new FileCacheStorage(linkPath);
        expect(() => storage.read()).toThrow(/symlink/i);
        expect(() => storage.write("{}")).toThrow(/symlink/i);
        expect(() => storage.clear()).toThrow(/symlink/i);
        expect(fs.existsSync(targetPath)).toBe(true);
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });

  describe("Fase 2: Resilience, Single-Flight, Timeout & Masking di GarminAuthManager", () => {
    it("harus melakukan single-flight deduplication saat 4 panggilan getAccessToken() konkuren", async () => {
      let resolveFetch!: (val: unknown) => void;
      const fetchPromise = new Promise((res) => {
        resolveFetch = res;
      });
      const mockFetch = vi.fn().mockReturnValue(fetchPromise);

      const auth = new GarminAuthManager({
        apiKey: "valid_api_key_12345",
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      const p1 = auth.getAccessToken();
      const p2 = auth.getAccessToken();
      const p3 = auth.getAccessToken();
      const p4 = auth.getAccessToken();

      resolveFetch({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/plain" }),
        text: async () => "single_flight_token",
      });

      const results = await Promise.all([p1, p2, p3, p4]);
      expect(results).toEqual([
        "single_flight_token",
        "single_flight_token",
        "single_flight_token",
        "single_flight_token",
      ]);
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("harus melempar GarminAuthError berkode UPSTREAM_ERROR jika respons token kosong", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => ({}),
      });

      const auth = new GarminAuthManager({
        apiKey: "valid_api_key_12345",
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      await expect(auth.getAccessToken()).rejects.toMatchObject({
        name: "GarminAuthError",
        errorCode: "UPSTREAM_ERROR",
      });
    });

    it("harus menyertakan AbortSignal timeout dan redirect: 'error' saat token exchange", async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "text/plain" }),
        text: async () => "token_with_signal",
      });

      const auth = new GarminAuthManager({
        apiKey: "valid_api_key_12345",
        fetchFn: mockFetch as unknown as typeof fetch,
        storage: new MemoryStorage(),
      });

      await auth.getAccessToken();
      const fetchOptions = mockFetch.mock.calls[0][1] as RequestInit;
      expect(fetchOptions.redirect).toBe("error");
      expect(fetchOptions.signal).toBeInstanceOf(AbortSignal);
    });

    it("maskSecret harus menyensor penuh secret < 16 karakter agar tidak bocor 8 karakter", () => {
      expect(maskSecret("1234567890")).toBe("*****");
      expect(maskSecret("123456789012345")).toBe("*****");
    });

    it("harus membersihkan JSON cache korup pada FileCacheStorage dan menangani HTTP 429 + body panjang", async () => {
      const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "garmin-corrupt-"));
      const cachePath = path.join(tempDir, "corrupt.json");
      fs.writeFileSync(cachePath, "{invalid-json", { encoding: "utf-8", mode: 0o600 });

      try {
        const mockFetch = vi.fn().mockResolvedValue({
          ok: false,
          status: 429,
          statusText: "Too Many Requests",
          headers: new Headers({ "Retry-After": "45" }),
          text: async () => "rate limited",
        });

        const auth = new GarminAuthManager({
          apiKey: "valid_api_key_12345",
          fetchFn: mockFetch as unknown as typeof fetch,
          cacheFilePath: cachePath,
        });

        await expect(auth.getAccessToken()).rejects.toMatchObject({
          errorCode: "RATE_LIMITED",
          statusCode: 429,
        });
        expect(fs.existsSync(cachePath)).toBe(false);

        const longErrorFetch = vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          statusText: "Bad Request",
          headers: new Headers(),
          text: async () => "X".repeat(1000),
        });
        const authBad = new GarminAuthManager({
          apiKey: "valid_api_key_12345",
          fetchFn: longErrorFetch as unknown as typeof fetch,
          storage: new MemoryStorage(),
        });

        try {
          await authBad.getAccessToken();
        } catch (err: unknown) {
          const msg = (err as Error).message;
          expect(msg.length).toBeLessThan(750);
          expect((msg.match(/X/g) ?? []).length).toBeLessThanOrEqual(600);
        }
      } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    });
  });
});
