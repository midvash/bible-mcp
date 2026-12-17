/**
 * Porta interna para outro worker da Cloudflare usar as ferramentas da Bíblia
 * sem passar pela internet: o Midvash Connect (MCP do Pro, em
 * connect.midvash.com) chama `BibleTools` por service binding.
 *
 * Quem chega por aqui não passa pelo limite por IP: o worker que chama já
 * cobra por conta. Os dados e o cache são os mesmos do mcp.midvash.com.
 */
import type { Env } from './env';
import type { ConnectionContext } from './lib/context';
import { handleMcpMessage } from './mcp/server';
import type { ToolDefinition, ToolResult } from './mcp/types';
import { TOOLS } from './tools';

/**
 * As definições das ferramentas, sem `_meta`. O `_meta` aponta para telas
 * `ui://` que só este servidor entrega: um host que lesse a definição no
 * Connect tentaria abrir uma tela que lá não existe.
 */
export function internalToolList(): ToolDefinition[] {
  return TOOLS.map(({ definition }) => {
    const { _meta, ...rest } = definition;
    return rest;
  });
}

/**
 * Roda uma ferramenta com todas as versões e idiomas liberados. Sempre devolve
 * um resultado de ferramenta: erro de protocolo (ferramenta inexistente,
 * argumento errado) vira `isError`, que é o que o MCP do Connect repassa.
 */
export async function callInternalTool(
  env: Env,
  executionCtx: ExecutionContext,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const connectionCtx: ConnectionContext = {
    allowedVersions: null,
    allowedLanguages: null,
    licensed: true,
    nanoId: 'connect',
    env,
  };
  const response = await handleMcpMessage(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
    connectionCtx,
    executionCtx,
  );
  if (response && 'result' in response) return response.result as ToolResult;
  const message = response && 'error' in response ? response.error.message : 'No response.';
  return { content: [{ type: 'text', text: message }], isError: true };
}
