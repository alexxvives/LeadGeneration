import { getD1Binding } from "@/lib/cf";
import { getDb } from "@/lib/db";
import type { McpRuntime } from "./types";

export async function defaultMcpRuntime(): Promise<McpRuntime> {
  const binding = await getD1Binding();
  return {
    lookupDb: getDb(binding),
    dbForWorkspace: (workspaceId) => getDb(binding, workspaceId),
    metered: Boolean(binding),
    ensureSchema: async () => {
      if (binding) {
        const { ensureWave3Schema } = await import("@/lib/db/ensure-schema");
        await ensureWave3Schema(binding);
      }
    },
  };
}
