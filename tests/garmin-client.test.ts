import { describe, expect, it, vi } from "vitest";

import { GarminAuthError } from "../src/client/auth.js";
import { GARMIN_ENDPOINTS, buildEndpoint } from "../src/client/endpoints.js";
import { GarminHttpClient } from "../src/client/garmin-client.js";

import type { GarminAuthManager } from "../src/client/auth.js";

describe("GarminHttpClient (TDD)", () => {
  it("harus menyertakan header Authorization: Bearer dari authManager", async () => {
    const mockAuthManager = {
      getAccessToken: vi.fn().mockResolvedValue("test_access_token_123"),
      invalidateToken: vi.fn(),
    } as unknown as GarminAuthManager;

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      json: async () => ({ calendarDate: "2026-10-25", totalSteps: 8500 }),
    });

    const client = new GarminHttpClient({
      baseUrl: "https://personal.connectapi.garmin.com",
      authManager: mockAuthManager,
      fetchFn: mockFetch as unknown as typeof fetch,
      isSandbox: false,
    });

    const result = await client.getDailySummary("2026-10-25");

    expect(result).toEqual({
      data: { calendarDate: "2026-10-25", totalSteps: 8500 },
    });
    expect(mockFetch).toHaveBeenCalledWith(
      "https://personal.connectapi.garmin.com/usersummary-service/usersummary/daily?calendarDate=2026-10-25",
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test_access_token_123",
        }),
      }),
    );
  });

  it("harus mengembalikan ApiError jika server memberikan respons 404 atau 500", async () => {
    const mockAuthManager = {
      getAccessToken: vi.fn().mockResolvedValue("test_access_token_123"),
      invalidateToken: vi.fn(),
    } as unknown as GarminAuthManager;

    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: "Not Found",
      text: async () => "Data aktivitas tidak ditemukan",
    });

    const client = new GarminHttpClient({
      baseUrl: "https://personal.connectapi.garmin.com",
      authManager: mockAuthManager,
      fetchFn: mockFetch as unknown as typeof fetch,
      isSandbox: false,
    });

    const result = await client.getActivityDetails(999999);

    expect(result).toEqual({
      error: true,
      statusCode: 404,
      message: expect.stringContaining("404 Not Found"),
    });
  });

  it("harus me-retry sekali dan meng-invalidate token jika menerima respons 401 Unauthorized", async () => {
    const mockAuthManager = {
      getAccessToken: vi
        .fn()
        .mockResolvedValueOnce("expired_token")
        .mockResolvedValueOnce("fresh_token"),
      invalidateToken: vi.fn(),
    } as unknown as GarminAuthManager;

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        text: async () => "Token expired",
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => [{ activityId: 101, activityName: "Morning Run" }],
      });

    const client = new GarminHttpClient({
      baseUrl: "https://personal.connectapi.garmin.com",
      authManager: mockAuthManager,
      fetchFn: mockFetch as unknown as typeof fetch,
      isSandbox: false,
    });

    const result = await client.searchActivities({ activityType: "running" });

    expect(mockAuthManager.invalidateToken).toHaveBeenCalledTimes(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      data: [{ activityId: 101, activityName: "Morning Run" }],
    });
  });

  it("harus mengembalikan data biner ArrayBuffer saat mengunduh file FIT", async () => {
    const mockAuthManager = {
      getAccessToken: vi.fn().mockResolvedValue("valid_token"),
      invalidateToken: vi.fn(),
    } as unknown as GarminAuthManager;

    const dummyBuffer = new Uint8Array([14, 0, 0, 0, 46, 70, 73, 84]).buffer; // header minimal .FIT

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/octet-stream" }),
      arrayBuffer: async () => dummyBuffer,
    });

    const client = new GarminHttpClient({
      baseUrl: "https://personal.connectapi.garmin.com",
      authManager: mockAuthManager,
      fetchFn: mockFetch as unknown as typeof fetch,
      isSandbox: false,
    });

    const result = await client.downloadActivityFit(12345);

    expect(result).toEqual({ data: dummyBuffer });
    expect(mockFetch).toHaveBeenCalledWith(
      "https://personal.connectapi.garmin.com/download-service/files/activity/12345",
      expect.anything(),
    );
  });

  it("harus menggunakan chunking otomatis pada getSleepSummariesRange bila rentang > 31 hari", async () => {
    const mockAuthManager = {
      getAccessToken: vi.fn().mockResolvedValue("valid_token"),
      invalidateToken: vi.fn(),
    } as unknown as GarminAuthManager;

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => [{ calendarDate: "2026-09-01", sleepTimeSeconds: 28000 }],
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        json: async () => [{ calendarDate: "2026-10-05", sleepTimeSeconds: 27000 }],
      });

    const client = new GarminHttpClient({
      baseUrl: "https://personal.connectapi.garmin.com",
      authManager: mockAuthManager,
      fetchFn: mockFetch as unknown as typeof fetch,
      isSandbox: false,
    });

    // 2026-09-01 s.d. 2026-10-10 = 40 hari inklusif (> 31 hari)
    const result = await client.getSleepSummariesRange("2026-09-01", "2026-10-10");

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      data: [
        { calendarDate: "2026-09-01", sleepTimeSeconds: 28000 },
        { calendarDate: "2026-10-05", sleepTimeSeconds: 27000 },
      ],
    });
  });

  describe("Fase 3a: Error Mapping & Credential Protection", () => {
    const sentinelApiKey = "SENTINEL_SECRET_API_KEY_987654321";
    const sentinelBearerToken = "SENTINEL_BEARER_TOKEN_ABCDEF123456";

    it("harus memetakan error AUTH_KEY_REJECTED jika authManager gagal autentikasi key", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockRejectedValue(
          new GarminAuthError(
            "AUTH_KEY_REJECTED",
            "API Key Garmin Connect ditolak (kedaluwarsa, dicabut, atau salah). Silakan buat API key baru di https://developer.garmin.com/gc-developer-program/personal/ dan perbarui nilai GARMIN_PERSONAL_API_KEY di lingkungan Anda. / Garmin Connect API Key rejected (expired, revoked, or invalid). Please generate a new API key at https://developer.garmin.com/gc-developer-program/personal/ and update your GARMIN_PERSONAL_API_KEY environment variable.",
            401,
          ),
        ),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: vi.fn() as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("AUTH_KEY_REJECTED");
        expect(res.statusCode).toBe(401);
        expect(res.message).toContain("https://developer.garmin.com/gc-developer-program/personal/");
        expect(res.message).not.toContain(sentinelApiKey);
      }
    });

    it("harus memetakan error AUTH_TOKEN_REJECTED jika request data tetap 401 setelah satu kali refresh token", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        text: async () => "Token rejected",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("AUTH_TOKEN_REJECTED");
        expect(res.statusCode).toBe(401);
        expect(res.message).toContain("Akses ditolak (HTTP 401)");
        expect(res.message).not.toContain(sentinelBearerToken);
      }
      expect(mockAuthManager.invalidateToken).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("harus memetakan error RATE_LIMITED dan mengekstrak Retry-After jika ada", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        headers: new Headers({ "Retry-After": "120" }),
        text: async () => `Rate limit exceeded for token ${sentinelBearerToken}`,
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("RATE_LIMITED");
        expect(res.statusCode).toBe(429);
        expect(res.retryAfter).toBe("120");
        expect(res.message).toContain("120 detik");
        expect(res.message).not.toContain(sentinelBearerToken);
      }
    });

    it("harus memetakan error RATE_LIMITED tanpa mengarang angka bila header Retry-After tidak ada", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("token_123"),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        headers: new Headers(),
        text: async () => "Quota exceeded",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("RATE_LIMITED");
        expect(res.retryAfter).toBeUndefined();
        expect(res.message).toContain("Silakan coba lagi beberapa saat kemudian");
      }
    });

    it("harus memetakan error UPSTREAM_ERROR saat menerima respons 5xx dari Garmin", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("token_123"),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        text: async () => "Garmin backend maintenance",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("UPSTREAM_ERROR");
        expect(res.statusCode).toBe(503);
        expect(res.message).toContain("Terjadi kesalahan internal pada server Garmin (HTTP 503)");
      }
    });

    it("harus memetakan error BAD_REQUEST saat menerima respons 400 dari Garmin dengan konteks error", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("token_123"),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () => "Invalid date range parameters",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("BAD_REQUEST");
        expect(res.statusCode).toBe(400);
        expect(res.message).toContain("Invalid date range parameters");
      }
    });

    it("harus memetakan error NETWORK_ERROR saat fetch melempar exception jaringan", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockRejectedValue(new Error("fetch failed: ENOTFOUND api.garmin.com"));

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("NETWORK_ERROR");
        expect(res.message).toContain("Koneksi jaringan ke server Garmin gagal");
        expect(res.message).not.toContain(sentinelBearerToken);
      }
    });
  });

  describe("Commit 7: Data Request Reliability, Timeouts & Retry Policy", () => {
    const sentinelApiKey = "SENTINEL_SECRET_API_KEY_987654321";
    const sentinelBearerToken = "SENTINEL_BEARER_TOKEN_ABCDEF123456";

    it("harus memetakan timeout eksplisit ke NETWORK_ERROR dan menyensor kredensial", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      // Mock fetch melempar DOMException TimeoutError
      const timeoutErr = new Error("The operation was aborted due to timeout");
      timeoutErr.name = "TimeoutError";
      const mockFetch = vi.fn().mockRejectedValue(timeoutErr);

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        timeoutMs: 1000,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("NETWORK_ERROR");
        expect(res.message).toContain("waktu habis (timeout setelah 1000ms)");
        expect(res.message).not.toContain(sentinelBearerToken);
        expect(res.message).not.toContain(sentinelApiKey);
      }
      // Memastikan dilakukan retry satu kali (total 2 panggilan)
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("harus berhasil jika percobaan pertama gagal (HTTP 502/503/504) tetapi retry berhasil", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 504,
          statusText: "Gateway Timeout",
          text: async () => "Gateway Timeout",
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ calendarDate: "2026-10-25", totalSteps: 10500 }),
        });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("data" in res).toBe(true);
      if ("data" in res) {
        expect(res.data.totalSteps).toBe(10500);
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("harus berhasil jika percobaan pertama gagal NETWORK_ERROR tetapi retry berhasil", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi
        .fn()
        .mockRejectedValueOnce(new Error("socket hang up"))
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          json: async () => ({ calendarDate: "2026-10-25", totalSteps: 10500 }),
        });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("data" in res).toBe(true);
      if ("data" in res) {
        expect(res.data.totalSteps).toBe(10500);
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("harus mengembalikan error jika percobaan pertama dan kedua sama-sama gagal (retry gagal dua kali)", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 503,
        statusText: "Service Unavailable",
        text: async () => "Service Unavailable",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("UPSTREAM_ERROR");
        expect(res.statusCode).toBe(503);
      }
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });

    it("TIDAK boleh me-retry jika menerima HTTP 400 (Bad Request)", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        text: async () => "Parameter error",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("BAD_REQUEST");
        expect(res.statusCode).toBe(400);
      }
      // Dipanggil HANYA 1 kali (tidak ada retry untuk 400)
      expect(mockFetch).toHaveBeenCalledTimes(1);
    });

    it("TIDAK boleh me-retry GET data untuk HTTP 401 (hanya refresh token 1x tanpa network retry)", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(sentinelBearerToken),
        invalidateToken: vi.fn(),
        getApiKey: () => sentinelApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        text: async () => "Unauthorized",
      });

      const client = new GarminHttpClient({
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
        retryBackoffMs: 1,
      });

      const res = await client.getDailySummary("2026-10-25");
      expect("error" in res && res.error).toBe(true);
      if ("error" in res) {
        expect(res.errorCode).toBe("AUTH_TOKEN_REJECTED");
        expect(res.statusCode).toBe(401);
      }
      // Dipanggil 2 kali (panggilan pertama 401, refresh token, panggilan kedua setelah refresh 401; TIDAK ADA retry ke-3)
      expect(mockFetch).toHaveBeenCalledTimes(2);
    });
  });

  describe("Hardening Ketahanan API: Body Kosong, Rate Limit & Auto Token Refresh", () => {
    it("harus menangani respons 200 OK dengan body teks kosong secara aman dan mengembalikan data objek kosong", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("test_token"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-type": "application/json" }),
        text: async () => "",
      });

      const client = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const result = await client.getDailySummary("2026-10-25");
      expect(result).toEqual({ data: {} });
    });

    it("harus menangani respons 204 No Content (body kosong) secara aman", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("test_token"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        statusText: "No Content",
        headers: new Headers(),
        text: async () => "   ",
      });

      const client = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const result = await client.getDailySummary("2026-10-25");
      expect(result).toEqual({ data: {} });
    });

    it("harus menyertakan pesan retry yang jelas saat terkena rate limit 429 dengan Retry-After", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("test_token"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: false,
        status: 429,
        statusText: "Too Many Requests",
        headers: new Headers({ "Retry-After": "60" }),
        text: async () => "Rate limit hit",
      });

      const client = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const result = await client.getDailySummary("2026-10-25");
      expect("error" in result && result.error).toBe(true);
      if ("error" in result) {
        expect(result.errorCode).toBe("RATE_LIMITED");
        expect(result.statusCode).toBe(429);
        expect(result.retryAfter).toBe("60");
        expect(result.message).toContain("60 detik");
      }
    });

    it("harus melakukan auto-refresh token saat token pertama kedaluwarsa (401) dan menyelesaikan request dengan token kedua", async () => {
      const mockAuthManager = {
        getAccessToken: vi
          .fn()
          .mockResolvedValueOnce("token_kedaluwarsa")
          .mockResolvedValueOnce("token_baru_segar"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const mockFetch = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          status: 401,
          statusText: "Unauthorized",
          text: async () => "Jwt token expired",
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          headers: new Headers({ "content-type": "application/json" }),
          text: async () => JSON.stringify({ calendarDate: "2026-10-25", totalSteps: 12000 }),
        });

      const client = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const result = await client.getDailySummary("2026-10-25");
      expect(mockAuthManager.invalidateToken).toHaveBeenCalledTimes(1);
      expect(mockFetch).toHaveBeenCalledTimes(2);

      // Verifikasi request kedua menggunakan token baru
      const secondCallHeaders = (mockFetch.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
      expect(secondCallHeaders["Authorization"]).toBe("Bearer token_baru_segar");

      expect(result).toEqual({
        data: { calendarDate: "2026-10-25", totalSteps: 12000 },
      });
    });

    it("buildEndpoint harus melakukan URL-encoding pada parameter path agar aman dari traversal dan karakter khusus", () => {
      const built = buildEndpoint(GARMIN_ENDPOINTS.HRV_DAILY, {
        calendarDate: "../../userprofile?admin=true#frag",
      });
      expect(built).toBe(
        "/hrv-service/hrv/..%2F..%2Fuserprofile%3Fadmin%3Dtrue%23frag",
      );
      expect(built).not.toContain("../");
      expect(built).not.toContain("?admin");
    });
  });

  describe("Fase 2: Hardening GarminHttpClient (Size Cap, Redirect, Empty Array & Sanitasi)", () => {
    it("harus mengembalikan [] (bukan {}) saat searchActivities menerima respons 204 atau body kosong", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("test_token"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 204,
        statusText: "No Content",
        headers: new Headers(),
        text: async () => "",
      });

      const client = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch as unknown as typeof fetch,
        isSandbox: false,
      });

      const result = await client.searchActivities({ activityType: "running" });
      expect(result).toEqual({ data: [] });
      expect(mockFetch.mock.calls[0][1]).toMatchObject({ redirect: "error" });
    });

    it("harus menolak downloadActivityFit jika Content-Length atau byteLength melebihi 25 MB", async () => {
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue("test_token"),
        invalidateToken: vi.fn(),
      } as unknown as GarminAuthManager;

      const arrayBufferSpy = vi.fn();
      const mockFetchByHeader = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": String(26 * 1024 * 1024) }),
        arrayBuffer: arrayBufferSpy,
      });

      const client1 = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetchByHeader as unknown as typeof fetch,
        isSandbox: false,
      });

      const res1 = await client1.downloadActivityFit(12345);
      expect("error" in res1 && res1.error).toBe(true);
      expect(arrayBufferSpy).not.toHaveBeenCalled();

      const oversizedBuffer = new ArrayBuffer(25 * 1024 * 1024 + 1);
      const mockFetchByBuffer = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: async () => oversizedBuffer,
      });

      const client2 = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetchByBuffer as unknown as typeof fetch,
        isSandbox: false,
      });

      const res2 = await client2.downloadActivityFit(12345);
      expect("error" in res2 && res2.error).toBe(true);
    });

    it("harus menyamarkan token/API key pada error catch refresh 401 dan memotong body error panjang", async () => {
      const secretApiKey = "secret_api_key_sentinel_999";
      const secretToken = "secret_bearer_token_sentinel_888";

      const mockAuthManager = {
        getAccessToken: vi
          .fn()
          .mockResolvedValueOnce(secretToken)
          .mockRejectedValueOnce(new Error(`Refresh fail key=${secretApiKey} token=${secretToken}`)),
        invalidateToken: vi.fn(),
        getApiKey: () => secretApiKey,
      } as unknown as GarminAuthManager;

      const mockFetch401 = vi.fn().mockResolvedValue({
        ok: false,
        status: 401,
        statusText: "Unauthorized",
        text: async () => "Expired",
      });

      const client1 = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetch401 as unknown as typeof fetch,
        isSandbox: false,
      });

      const res401 = await client1.getDailySummary("2026-10-25");
      expect("error" in res401 && res401.error).toBe(true);
      if ("error" in res401) {
        expect(res401.message).not.toContain(secretApiKey);
        expect(res401.message).not.toContain(secretToken);
        expect(res401.message).toContain("[REDACTED]");
      }

      const mockAuthOk = {
        getAccessToken: vi.fn().mockResolvedValue(secretToken),
        invalidateToken: vi.fn(),
        getApiKey: () => secretApiKey,
      } as unknown as GarminAuthManager;

      const mockFetchLongBody = vi.fn().mockResolvedValue({
        ok: false,
        status: 400,
        statusText: "Bad Request",
        headers: new Headers(),
        text: async () => "A".repeat(10_000),
      });

      const client2 = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthOk,
        fetchFn: mockFetchLongBody as unknown as typeof fetch,
        isSandbox: false,
      });

      const res400 = await client2.getDailySummary("2026-10-25");
      expect("error" in res400 && res400.error).toBe(true);
      if ("error" in res400) {
        expect((res400.message.match(/A/g) ?? []).length).toBeLessThanOrEqual(600);
        expect(res400.message.length).toBeLessThan(750);
      }
    });

    it("harus mengembalikan NETWORK_ERROR / UPSTREAM_ERROR ter-sanitasi saat pembacaan body HTTP 200 gagal", async () => {
      const secretApiKey = "secret_api_key_body_fail";
      const secretToken = "secret_bearer_token_body_fail";
      const mockAuthManager = {
        getAccessToken: vi.fn().mockResolvedValue(secretToken),
        invalidateToken: vi.fn(),
        getApiKey: () => secretApiKey,
      } as unknown as GarminAuthManager;

      const mockFetchArrayBufErr = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        arrayBuffer: async () => {
          throw new Error(`stream reset token=${secretToken} key=${secretApiKey}`);
        },
      });
      const clientFit = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetchArrayBufErr as unknown as typeof fetch,
        isSandbox: false,
      });
      const fitRes = await clientFit.downloadActivityFit(12345);
      expect("error" in fitRes && fitRes.error).toBe(true);
      if ("error" in fitRes) {
        expect(fitRes.errorCode).toBe("NETWORK_ERROR");
        expect(fitRes.message).not.toContain(secretToken);
        expect(fitRes.message).not.toContain(secretApiKey);
      }

      const mockFetchTextErr = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => {
          throw new Error("premature close");
        },
      });
      const clientText = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetchTextErr as unknown as typeof fetch,
        isSandbox: false,
      });
      const textRes = await clientText.getDailySummary("2026-10-25");
      expect("error" in textRes && textRes.error).toBe(true);
      if ("error" in textRes) {
        expect(textRes.errorCode).toBe("NETWORK_ERROR");
      }

      const mockFetchJsonErr = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => {
          throw new SyntaxError("Unexpected token");
        },
      });
      const clientJson = new GarminHttpClient({
        baseUrl: "https://personal.connectapi.garmin.com",
        authManager: mockAuthManager,
        fetchFn: mockFetchJsonErr as unknown as typeof fetch,
        isSandbox: false,
      });
      const jsonRes = await clientJson.getDailySummary("2026-10-25");
      expect("error" in jsonRes && jsonRes.error).toBe(true);
      if ("error" in jsonRes) {
        expect(jsonRes.errorCode).toBe("UPSTREAM_ERROR");
      }
    });
  });
});
