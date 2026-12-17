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

/** R2 falso: guarda quais chaves foram lidas e devolve João 3:16 de cada versão. */
const keysRead: string[] = [];
const bucket = {
  get: async (key: string) => {
    keysRead.push(key);
    const version = key.split('/')[0];
    const verses = Array.from({ length: 36 }, (_, i) => `${version} 3:${i + 1}`);
    return { text: async () => JSON.stringify(verses) };
  },
} as unknown as R2Bucket;

/** Sem limitador nenhum: a porta interna não cobra por IP. */
const env = { R2_BUCKET: bucket } as Env;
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

  it('enxerga as versões licenciadas do site (NVI, ARA, NLT)', async () => {
    const result = await tools.callTool('list_versions', { language: 'pt-br' });
    const text = result.content[0].text;
    expect(text).toContain('NVI');
    expect(text).toContain('ARA');
    const en = await tools.callTool('list_versions', { language: 'en' });
    expect(en.content[0].text).toContain('NLT');
  });

  it('lê a NVI de verdade, com o crédito, sem trocar pela livre', async () => {
    keysRead.length = 0;
    const result = await tools.callTool('get_verse', { version: 'nvi', book: 'John', chapter: 3, verse: 16 });
    expect(result.isError).toBeFalsy();
    expect(keysRead).toContain('nvi/43/3.json');
    expect(result.content[0].text).toContain('nvi 3:16');
    expect(result.content[0].text).toContain('Biblica');
  });

  it('versão que o Midvash não tem é erro claro, não troca silenciosa', async () => {
    const result = await tools.callTool('get_verse', { version: 'esv', book: 'John', chapter: 3, verse: 16 });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('"ESV" is not available on Midvash');
    expect(result.content[0].text).toContain('NIV (`niv`)');
  });
});

