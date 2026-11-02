#!/usr/bin/env node
/**
 * Garmin Connect MCP Server
 *
 * Mengekspos data biometrik, aktivitas lari, sleep hypnogram, overnight HRV,
 * body battery, dan telemetri biner FIT dari Garmin Connect Personal API sebagai MCP tools.
 *
 * Kredensial: GARMIN_PERSONAL_API_KEY (dibuat di web Garmin Connect).
 */

import process from "node:process";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerActivityTools } from "./tools/activities.js";
import { registerStreamTools } from "./tools/streams.js";
import { registerWellnessTools } from "./tools/wellness.js";

const server = new McpServer({
  name: "garmin-connect-mcp",
  version: "0.2.0",
});

// Daftarkan seluruh kelompok tools MCP
registerWellnessTools(server);
registerActivityTools(server);
registerStreamTools(server);

async function main(): Promise<void> {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[garmin-connect-mcp] Server aktif dan mendengarkan via stdio.");
}

main().catch((err: unknown) => {
  console.error("[garmin-connect-mcp] Fatal error saat inisialisasi server:", err);
  process.exit(1);
});
