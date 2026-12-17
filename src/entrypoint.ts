import { WorkerEntrypoint } from 'cloudflare:workers';
import type { Env } from './env';
import { callInternalTool, internalToolList } from './internal';
import type { ToolDefinition, ToolResult } from './mcp/types';

/**
 * RPC por service binding (ver src/internal.ts). Sem rota pública: só um
 * worker da mesma conta, com o binding declarado, alcança esta classe.
 */
export class BibleTools extends WorkerEntrypoint<Env> {
  listTools(): ToolDefinition[] {
    return internalToolList();
  }

  callTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    return callInternalTool(this.env, this.ctx, name, args);
  }
}
