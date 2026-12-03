import type { Env } from '../env';

/**
 * Camada de busca sobre o índice FTS5 do MCP (D1 `midvash-mcp-search`).
 *
 * O índice guarda o texto de cada versão do catálogo (src/data/versions.ts),
 * em duas tabelas FTS5 sobre o mesmo conteúdo:
 *
 *  - `search_verses_fts` → tokenizer `unicode61 remove_diacritics 2`.
 *    Busca por termos e frases, insensível a acento e caixa. Ranking BM25.
 *  - `search_verses_tri` → tokenizer `trigram`. Casa substring/prefixo
 *    (`ressurrei` → `ressurreição`, `ressuscitou`), usado como fallback
 *    quando a busca por termos não retorna nada.
 *
 * Este módulo só lê. O índice é populado por scripts/seed-mcp-search.sh.
 */

/**
 * Versão de referência de cada locale. Hoje só as chaves importam (são os
 * locales do material de estudo); en/es/pt-br apontam pra versões livres do
 * catálogo — nunca pra uma versão sem licença pra redistribuir.
 */
export const INDEX_VERSION_BY_LOCALE = {
  de: 'luth1912',
  en: 'bsb',
  es: 'rvr1909',
  fr: 'darby-fr',
  it: 'riveduta',
  ko: 'kor',
  'pt-br': 'onbv',
  ru: 'synodal',
  zh: 'cuvs',
} as const;

export type IndexLocale = keyof typeof INDEX_VERSION_BY_LOCALE;

const INDEX_LOCALES = new Set<string>(Object.keys(INDEX_VERSION_BY_LOCALE));

/**
 * Resolve o locale do índice a usar para o idioma de uma versão bíblica.
 * `pt-pt` cai no índice pt-br. Idiomas-fonte (he, la, gr) não têm índice.
 */
export function indexLocaleForLanguage(language: string): IndexLocale | null {
  const lang = language.toLowerCase().trim();
  if (lang === 'pt' || lang === 'pt-pt' || lang === 'pt-br') return 'pt-br';
  return INDEX_LOCALES.has(lang) ? (lang as IndexLocale) : null;
}

/** Retorna a versão indexada de um locale — ex.: 'pt-br' → 'onbv'. */
export function indexVersionForLocale(locale: IndexLocale): string {
  return INDEX_VERSION_BY_LOCALE[locale];
}

// ─── Normalização e parsing da query ─────────────────────────────────────

/**
 * Escritas que o tokenizer do FTS5 não sabe limpar. O `remove_diacritics 2`
 * tira acento latino e grego, mas não os sinais de vogal do árabe nem o
 * niqqud do hebraico, e quem busca digita sem eles. Então o índice guarda
 * esses idiomas já dobrados (o seed aplica as mesmas regras, ver
 * scripts/seed-mcp-versions.mjs) e a query passa por aqui antes do `MATCH`.
 * O texto que o usuário lê vem do R2, intacto.
 *
 * Árabe (SVD, todo vocalizado: `ٱللهُ`):
 *  - remove harakat, tanwin, shadda, sukun, alef superscrito, marcas
 *    corânicas e tatweel;
 *  - unifica as formas de alef (ٱ أ إ آ → ا) e alef maqsura (ى → ي).
 */
export function foldArabic(input: string): string {
  return input
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
    .replace(/[\u0671\u0622\u0623\u0625]/g, '\u0627')
    .replace(/\u0649/g, '\u064A');
}

/**
 * Hebraico (WLC, OSMH, ALEPPO gravam niqqud e ta'amim intercalados entre as
 * consoantes: `בְּרֵאשִׁית` são 11 codepoints para 6 letras). U+0591–U+05C7
 * remove todos, inclusive o sof pasuq. O maqaf (U+05BE) é hífen: viraria cola
 * entre palavras, então vira espaço.
 */
export function foldHebrew(input: string): string {
  return input.replace(/\u05BE/g, ' ').replace(/[\u0591-\u05C7]/g, '');
}

/** Árabe e hebraico dobrados; o resto passa igual. */
export function foldScripts(input: string): string {
  return foldHebrew(foldArabic(input));
}

/**
 * Minúscula sem marcas diacríticas — a mesma normalização que o índice
 * aplica, usada para conferir texto na mão (varredura por livro, outra
 * versão). Além de `foldScripts`:
 *
 *  - **Latim e grego politônico.** NFD separa a marca combinante da letra, e
 *    U+0300–U+036F remove a marca. `Coração` → `coracao`, `ἀγάπη` → `αγαπη`.
 *  - **Kana e hangul.** O NFD também separa o ゛/゜ do kana (ブ → フ + U+3099)
 *    e quebra a sílaba coreana em jamo; o NFC no fim recompõe, porque o
 *    índice guarda os caracteres compostos.
 *  - **Sigma final.** Em grego, `ς` só aparece em fim de palavra e `σ` no
 *    resto — a mesma letra. Sem unificar, quem digita `ουτωσ` não acha `ουτως`.
 */
export function normalizeText(input: string): string {
  return foldScripts(input)
    .normalize('NFD')
    .replace(/[\u0300-\u036F]/g, '') // marcas combinantes
    .normalize('NFC')
    .replace(/ς/g, 'σ') // sigma final → sigma
    .toLowerCase();
}

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

export interface ParsedQuery {
  /** Expressão pronta para o operador `MATCH` do FTS5. */
  match: string;
  /** Tokens normalizados — usados para conferir o texto de outra versão. */
  tokens: string[];
  /** true quando o usuário pediu frase exata (query entre aspas). */
  phrase: boolean;
}

/**
 * Converte a query do usuário numa expressão FTS5 segura.
 *
 * Cada token vira uma string entre aspas, o que neutraliza os operadores
 * do FTS5 (`AND`, `OR`, `NOT`, `NEAR`, `*`, `^`, `:`, parênteses) — sem
 * isso, uma query como `deus OR *` derruba a consulta.
 *
 * Query entre aspas → uma única frase (termos adjacentes).
 * Query solta      → todos os termos exigidos, em qualquer posição (AND).
 */
export function parseQuery(raw: string): ParsedQuery | null {
  const trimmed = raw.trim();
  const quoted = /^["“'](.+)["”']$/.exec(trimmed);
  const body = quoted ? quoted[1] : trimmed;

  // Dobra árabe e hebraico antes de quebrar em tokens: os sinais de vogal são
  // marcas (\p{M}), e o TOKEN_RE cortaria a palavra em cada um deles.
  const tokens = Array.from(foldScripts(body).matchAll(TOKEN_RE), (m) => m[0]);
  if (tokens.length === 0) return null;

  const escape = (t: string) => t.replace(/"/g, '""');
  const match = quoted
    ? `"${tokens.map(escape).join(' ')}"`
    : tokens.map((t) => `"${escape(t)}"`).join(' AND ');

  return {
    match,
    tokens: tokens.map(normalizeText),
    phrase: Boolean(quoted),
  };
}

const UNSPACED_SCRIPT_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u;

/**
 * Expressão para o índice de trigrama. O tokenizer exige pelo menos 3
 * caracteres por termo; termos menores são descartados.
 *
 * Frase exata só vem pra cá em japonês e chinês: sem espaço entre palavras,
 * o unicode61 indexa o trecho inteiro entre pontuações como um termo só, e a
 * frase nunca casa por termos. Ali o trigrama da frase inteira continua
 * literal; em escrita com espaço, viraria pedaço de palavra.
 */
export function trigramMatch(parsed: ParsedQuery): string | null {
  if (parsed.phrase) {
    const [phrase] = parsed.tokens;
    const unspaced =
      parsed.tokens.length === 1 && phrase.length >= 3 && UNSPACED_SCRIPT_RE.test(phrase);
    return unspaced ? `"${phrase.replace(/"/g, '""')}"` : null;
  }
  const usable = parsed.tokens.filter((t) => t.length >= 3);
  if (usable.length === 0) return null;
  return usable.map((t) => `"${t.replace(/"/g, '""')}"`).join(' AND ');
}

// ─── Consulta ────────────────────────────────────────────────────────────

export interface IndexHit {
  bookId: number;
  chapter: number;
  verse: number;
  /** Texto do versículo na versão indexada do idioma. */
  text: string;
  /** Trecho com os termos destacados em `**`. */
  snippet: string;
}

export interface SearchIndexOptions {
  /**
   * Slug da versão a buscar. Desde que as 35 versões do catálogo entraram no
   * índice, cada uma é buscada em si mesma — antes o índice tinha só uma
   * versão de referência por idioma, e o ranking de uma versão vinha
   * emprestado de outra.
   */
  version: string;
  /** Restringe a um livro (1..66). */
  bookId?: number;
  /** Restringe a um testamento. Ignorado quando `bookId` está definido. */
  testament?: 'old' | 'new';
  limit: number;
}

export interface SearchIndexResult {
  hits: IndexHit[];
  /** Qual índice respondeu: termos completos ou trigrama (substring). */
  strategy: 'terms' | 'trigram';
}

/** Último livro do Antigo Testamento — Malaquias. */
const LAST_OT_BOOK_ID = 39;

interface FtsRow {
  book_id: number;
  chapter: number;
  verse: number;
  text: string;
  snippet: string;
}

async function runFts(
  db: D1Database,
  table: 'search_verses_fts' | 'search_verses_tri',
  match: string,
  opts: SearchIndexOptions,
): Promise<IndexHit[]> {
  const filters: string[] = [`${table} MATCH ?`, 'version = ?'];
  const params: unknown[] = [match, opts.version];

  if (opts.bookId !== undefined) {
    filters.push('book_id = ?');
    params.push(opts.bookId);
  } else if (opts.testament === 'old') {
    filters.push('book_id <= ?');
    params.push(LAST_OT_BOOK_ID);
  } else if (opts.testament === 'new') {
    filters.push('book_id > ?');
    params.push(LAST_OT_BOOK_ID);
  }

  params.push(opts.limit);

  // O nome da tabela é interpolado, mas vem de um union type — nunca do usuário.
  const sql =
    `SELECT book_id, chapter, verse, text, ` +
    `snippet(${table}, 0, '**', '**', '…', 12) AS snippet ` +
    `FROM ${table} WHERE ${filters.join(' AND ')} ` +
    `ORDER BY bm25(${table}) LIMIT ?`;

  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<FtsRow>();

  return (results ?? []).map((r) => ({
    bookId: r.book_id,
    chapter: r.chapter,
    verse: r.verse,
    text: r.text,
    snippet: r.snippet ?? r.text,
  }));
}

/**
 * Busca no índice: primeiro por termos (BM25), depois por trigrama se a
 * busca por termos não achar nada. Uma consulta SQL por tentativa.
 */
export async function searchIndex(
  env: Env,
  parsed: ParsedQuery,
  opts: SearchIndexOptions,
): Promise<SearchIndexResult> {
  const db = env.SEARCH_DB;
  if (!db) throw new Error('SEARCH_DB binding não disponível.');

  const byTerms = await runFts(db, 'search_verses_fts', parsed.match, opts);
  if (byTerms.length > 0) {
    return { hits: byTerms, strategy: 'terms' };
  }

  // Nada por termos — tenta substring/prefixo (frase exata, só onde continua
  // literal: ver trigramMatch).
  const tri = trigramMatch(parsed);
  if (!tri) return { hits: [], strategy: 'terms' };

  const byTrigram = await runFts(db, 'search_verses_tri', tri, opts);
  return { hits: byTrigram, strategy: 'trigram' };
}

/**
 * Confere se o texto de um versículo satisfaz a query — usado quando os
 * resultados vêm do índice de um idioma mas serão exibidos noutra versão,
 * cuja tradução pode não conter os mesmos termos.
 */
export function textMatchesQuery(text: string, parsed: ParsedQuery): boolean {
  const haystack = normalizeText(text);
  if (parsed.phrase) return haystack.includes(parsed.tokens.join(' '));
  return parsed.tokens.every((t) => haystack.includes(t));
}
