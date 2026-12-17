import { describe, expect, it } from 'vitest';
import { BibleTools } from './entrypoint';
import type { Env } from './env';
import { TOOLS } from './tools';

const executionCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

// O cache do edge só existe no runtime.
(globalThis as unknown as { caches: unknown }).caches = {
  default: { match: async () => undefined, put: async () => {} },
};

/** Sem limitador nenhum: a porta interna não cobra por IP. */
const env = { R2_BUCKET: {} as R2Bucket } as Env;
const tools = new BibleTools(executionCtx, env);

describe('BibleTools (porta interna do Connect)', () => {
  it('lista as mesmas ferramentas do servidor público, sem as telas ui://', () => {
    const list = tools.listTools();
    expect(list.map((t) => t.name)).toEqual(TOOLS.map((t) => t.definition.name));
    expect(list.every((t) => !('_meta' in t))).toBe(true);
    // O servidor público continua com as telas.
    expect(TOOLS.some((t) => t.definition._meta)).toBe(true);
  });

  it('roda uma ferramenta sem passar pelo limite por IP', async () => {
    const result = await tools.callTool('list_books', { testament: 'new' });
    expect(result.isError).toBeFalsy();
    expect(result.content[0].text).toContain('Revelation');
  });

  it('ferramenta inexistente volta como erro de ferramenta, não exceção', async () => {
    const result = await tools.callTool('delete_everything', {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Tool not found');
  });
});
