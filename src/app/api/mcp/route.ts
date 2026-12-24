import { handleMcpHttp } from "@/lib/mcp/protocol";
import { defaultMcpRuntime } from "@/lib/mcp/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function handle(req: Request): Promise<Response> {
  return handleMcpHttp(req, await defaultMcpRuntime());
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const OPTIONS = handle;
