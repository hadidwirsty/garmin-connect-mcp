/**
 * Helper pembungkus respons CallToolResult untuk Model Context Protocol (MCP).
 */

import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export type GarminErrorCode =
  | "AUTH_KEY_REJECTED"
  | "AUTH_TOKEN_REJECTED"
  | "RATE_LIMITED"
  | "UPSTREAM_ERROR"
  | "BAD_REQUEST"
  | "NETWORK_ERROR";

export interface ApiSuccess<T> {
  data: T;
}

export interface ApiError {
  error: true;
  message: string;
  statusCode?: number;
  errorCode?: GarminErrorCode;
  retryAfter?: string | number;
}

export type ApiResult<T> = ApiSuccess<T> | ApiError;

export function isApiError<T>(result: ApiResult<T>): result is ApiError {
  return typeof result === "object" && result !== null && "error" in result && result.error === true;
}

export function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

export function successResult(data: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
  };
}
