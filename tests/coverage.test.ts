import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { describe, expect, it } from "vitest";

import { registerActivityTools } from "../src/tools/activities.js";
import {
  ALLOWLIST_OUT_OF_SCOPE,
  KNOWN_GAPS,
  TOOL_ENDPOINT_REGISTRY,
} from "../src/tools/registry.js";
import { registerStreamTools } from "../src/tools/streams.js";
import { registerWellnessTools } from "../src/tools/wellness.js";

import type { MethodPath } from "../src/tools/registry.js";

/**
 * Helper untuk mengekstrak semua "METHOD path" dari OpenAPI spec object.
 */
export function extractSpecMethodPaths(spec: {
  paths?: Record<string, Record<string, unknown>>;
}): MethodPath[] {
  const methodPaths: MethodPath[] = [];
  for (const [routePath, methods] of Object.entries(spec.paths ?? {})) {
    for (const method of Object.keys(methods)) {
      if (["get", "post", "put", "delete", "patch"].includes(method.toLowerCase())) {
        methodPaths.push(`${method.toUpperCase()} ${routePath}` as MethodPath);
      }
    }
  }
  return methodPaths.sort();
}

/**
 * Mengambil daftar nama seluruh tool MCP yang terdaftar di McpServer.
 */
export function getRegisteredServerTools(): string[] {
  const server = new McpServer({ name: "coverage-audit", version: "0.1.0" });
  registerWellnessTools(server);
  registerActivityTools(server);
  registerStreamTools(server);

  const registered = (
    server as unknown as { _registeredTools?: Record<string, unknown> }
  )._registeredTools;

  return Object.keys(registered ?? {}).sort();
}

describe("OpenAPI Spec vs MCP Tools Coverage Audit (Fase 1)", () => {
  const specPath = path.resolve(process.cwd(), "docs/openapi.json");
  const rawSpec = fs.readFileSync(specPath, "utf-8");
  const openApiDoc = JSON.parse(rawSpec) as {
    paths?: Record<string, Record<string, unknown>>;
  };
  const specMethodPaths = extractSpecMethodPaths(openApiDoc);

  // Kumpulan seluruh endpoint unik yang dipanggil oleh 20 tools di registry
  const coveredToolEndpoints = new Set<MethodPath>(
    Object.values(TOOL_ENDPOINT_REGISTRY).flat(),
  );

  it("1. setiap tool yang terdaftar di server ada di registry", () => {
    const serverTools = getRegisteredServerTools();
    const registryTools = Object.keys(TOOL_ENDPOINT_REGISTRY);

    expect(serverTools.length).toBe(20);
    expect(registryTools.length).toBe(20);

    for (const toolName of serverTools) {
      expect(
        registryTools.includes(toolName),
        `Tool "${toolName}" terdaftar di McpServer namun tidak ditemukan di TOOL_ENDPOINT_REGISTRY!`,
      ).toBe(true);

      const endpoints = TOOL_ENDPOINT_REGISTRY[toolName];
      expect(
        endpoints && endpoints.length > 0,
        `Tool "${toolName}" di registry tidak memiliki mapping endpoint!`,
      ).toBe(true);
    }
  });

  it("2. setiap endpoint di registry ada di spec (guard terhadap typo)", () => {
    for (const [toolName, endpoints] of Object.entries(TOOL_ENDPOINT_REGISTRY)) {
      for (const ep of endpoints) {
        expect(
          specMethodPaths.includes(ep),
          `Tool "${toolName}" memetakan endpoint "${ep}" yang TIDAK ADA di docs/openapi.json! (Cek typo)`,
        ).toBe(true);
      }
    }
  });

  it("3. setiap endpoint di spec punya tool, ATAU ada di ALLOWLIST_OUT_OF_SCOPE, ATAU ada di KNOWN_GAPS", () => {
    const unhandledEndpoints: string[] = [];

    for (const specEp of specMethodPaths) {
      const hasTool = coveredToolEndpoints.has(specEp);
      const isOutOfScope = specEp in ALLOWLIST_OUT_OF_SCOPE;
      const isKnownGap = specEp in KNOWN_GAPS;

      if (!hasTool && !isOutOfScope && !isKnownGap) {
        unhandledEndpoints.push(specEp);
      }
    }

    expect(
      unhandledEndpoints,
      `Terdapat endpoint OpenAPI yang belum tercakup, tidak di-allowlist, dan tidak ada di known gaps: ${unhandledEndpoints.join(
        ", ",
      )}`,
    ).toEqual([]);

    // Verifikasi kelayakan alasan tertulis
    for (const [ep, reason] of Object.entries(ALLOWLIST_OUT_OF_SCOPE)) {
      expect(
        typeof reason === "string" && reason.trim().length >= 10,
        `Alasan out-of-scope untuk "${ep}" tidak memadai (terlalu pendek atau kosong).`,
      ).toBe(true);
    }

    for (const [ep, entry] of Object.entries(KNOWN_GAPS)) {
      expect(
        typeof entry.reason === "string" && entry.reason.trim().length >= 10,
        `Alasan known gap untuk "${ep}" tidak memadai (terlalu pendek atau kosong).`,
      ).toBe(true);
    }
  });

  it("4. Ratchet: tes GAGAL jika entri di KNOWN_GAPS atau ALLOWLIST ternyata sudah punya tool, atau sudah tidak ada di spec", () => {
    // A. Pastikan semua entri di ALLOWLIST_OUT_OF_SCOPE valid
    for (const allowEp of Object.keys(ALLOWLIST_OUT_OF_SCOPE) as MethodPath[]) {
      expect(
        specMethodPaths.includes(allowEp),
        `Ratchet: "${allowEp}" ada di ALLOWLIST_OUT_OF_SCOPE tetapi sudah tidak ada di OpenAPI spec!`,
      ).toBe(true);

      expect(
        coveredToolEndpoints.has(allowEp),
        `Ratchet: "${allowEp}" ada di ALLOWLIST_OUT_OF_SCOPE tetapi sudah memiliki tool aktif! Hapus dari allowlist.`,
      ).toBe(false);
    }

    // B. Pastikan semua entri di KNOWN_GAPS valid
    for (const gapEp of Object.keys(KNOWN_GAPS) as MethodPath[]) {
      expect(
        specMethodPaths.includes(gapEp),
        `Ratchet: "${gapEp}" ada di KNOWN_GAPS tetapi sudah tidak ada di OpenAPI spec!`,
      ).toBe(true);

      expect(
        coveredToolEndpoints.has(gapEp),
        `Ratchet: "${gapEp}" ada di KNOWN_GAPS tetapi sudah memiliki tool aktif! Hapus dari known gaps.`,
      ).toBe(false);
    }

    // C. Verifikasi ekspektasi cakupan matematis
    expect(coveredToolEndpoints.size).toBe(17);
    expect(Object.keys(ALLOWLIST_OUT_OF_SCOPE).length).toBe(2);
    expect(Object.keys(KNOWN_GAPS).length).toBe(7);
    expect(
      coveredToolEndpoints.size +
        Object.keys(ALLOWLIST_OUT_OF_SCOPE).length +
        Object.keys(KNOWN_GAPS).length,
    ).toBe(specMethodPaths.length);
  });
});
