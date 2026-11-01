import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import { GarminAuthManager, maskSecret } from "../src/client/auth.js";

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
});
