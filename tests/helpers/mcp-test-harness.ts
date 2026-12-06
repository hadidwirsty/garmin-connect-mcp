import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export interface McpToolTextResult {
  isError?: boolean;
  content: Array<{ type: string; text: string }>;
}

export interface McpTestHarness {
  server: McpServer;
  client: Client;
  callTool: (toolName: string, args?: Record<string, unknown>) => Promise<McpToolTextResult>;
  listTools: () => Promise<Array<{ name: string; description?: string }>>;
  close: () => Promise<void>;
}

export async function createMcpTestHarness(
  registerFn: (server: McpServer) => void,
  name = "test-garmin-mcp",
): Promise<McpTestHarness> {
  const server = new McpServer({ name, version: "0.2.0" });
  registerFn(server);

  const client = new Client({ name: `${name}-client`, version: "0.2.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  return {
    server,
    client,
    callTool: async (toolName: string, args: Record<string, unknown> = {}) => {
      const res = await client.callTool({ name: toolName, arguments: args });
      return res as McpToolTextResult;
    },
    listTools: async () => {
      const res = await client.listTools();
      return res.tools;
    },
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}
