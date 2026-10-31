import { describe, expect, it, vi } from "vitest";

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
});
