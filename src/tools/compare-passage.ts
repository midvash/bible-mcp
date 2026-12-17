import { versionsFor } from '../data/licensed-versions';
import { isLanguageAllowed, type ConnectionContext } from '../lib/context';
import { resolveVersion } from '../lib/tool-guards';
import { attributionLine, bookNameForVersion } from '../lib/markdown';
import type { VersionDefinition } from '../data/versions';
import { fetchChapter } from '../lib/r2';
import { parseReference } from '../lib/reference-parser';
import type { Tool } from '../mcp/types';

const DEFAULT_COMPARE_VERSIONS = ['onbv', 'almeida-livre', 'kjv', 'rvr1909'];
const MAX_COMPARE_VERSIONS = 8;

function textResult(text: string, isError = false) {
  return { content: [{ type: 'text' as const, text }], isError };
}

function normalizeVersions(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((v) => String(v).toLowerCase().trim()).filter(Boolean);
  }
  if (typeof value === 'string') {
    return value
      .split(',')
      .map((v) => v.toLowerCase().trim())
      .filter(Boolean);
  }
  return [];
}

function defaultVersionsForConnection(ctx: ConnectionContext): string[] {
  if (ctx.allowedVersions && ctx.allowedVersions.length > 0) {
    return ctx.allowedVersions.slice(0, MAX_COMPARE_VERSIONS);
  }

  if (ctx.allowedLanguages && ctx.allowedLanguages.length > 0) {
    return versionsFor(ctx).filter((v) => isLanguageAllowed(ctx, v.language))
      .slice(0, MAX_COMPARE_VERSIONS)
      .map((v) => v.slug);
  }

  return DEFAULT_COMPARE_VERSIONS;
}

export const comparePassageTool: Tool = {
  definition: {
    name: 'compare_passage',
    description:
      'Compares the same Bible passage across multiple Bible versions and returns a Markdown side-by-side style comparison. Use this for translation comparison, sermon preparation, or study questions. For a single version, use get_passage.',
    inputSchema: {
      type: 'object',
      properties: {
        reference: {
          type: 'string',
          description:
            'Free-form Bible reference to compare. Accepts supported localized book names, abbreviations, whole chapters, and verse ranges. Examples: "John 3:16", "João 3:16-18", "Psalm 23".',
        },
        versions: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Optional list of Bible version slugs to compare. If omitted, uses versions enabled by the connection URL, or a small default set. Maximum 8 versions.',
        },
      },
      required: ['reference'],
    },
    annotations: {
      title: 'Compare Bible passage',
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },

  async handler(args, ctx, executionCtx) {
    const referenceInput = String(args.reference ?? '').trim();
    if (!referenceInput) {
      return textResult('Missing required parameter: reference.', true);
    }

    const parsed = parseReference(referenceInput);
    if (!parsed.ok) {
      return textResult(parsed.error, true);
    }

    // Comparar até 8 versões de um trecho que cruza capítulos daria uma parede
    // de texto sem serventia. A comparação é sobre redação, e redação se
    // compara em passagens curtas.
    if (parsed.reference.endChapter !== undefined) {
      return textResult(
        'compare_passage works within a single chapter. Compare a shorter passage, or use get_passage for the full range in one version.',
        true,
      );
    }

    const requestedVersions = normalizeVersions(args.versions);
    const versionSlugs = (requestedVersions.length > 0
      ? requestedVersions
      : defaultVersionsForConnection(ctx)
    ).slice(0, MAX_COMPARE_VERSIONS);

    if (versionSlugs.length === 0) {
      return textResult('No Bible versions available to compare.', true);
    }

    const { book, chapter, verseStart, verseEnd } = parsed.reference;
    const start = verseStart ?? 1;
    const endFromReference = verseEnd ?? verseStart;

    const sections: string[] = [];
    const errors: string[] = [];
    const shown: VersionDefinition[] = [];

    for (const versionSlug of versionSlugs) {
      // `resolveVersion` cobre as três checagens de uma vez, com o mesmo texto
      // que as outras tools usam. Aqui a falha não aborta: cada versão que não
      // dá é listada no rodapé e a comparação segue com as que dão.
      const resolved = resolveVersion(ctx, versionSlug, { required: true });
      if (!resolved.ok) {
        errors.push(`- ${resolved.message.replace(/\n/g, ' ')}`);
        continue;
      }
      const version = resolved.value;

      const verses = await fetchChapter(
        ctx.env,
        versionSlug,
        book.id,
        chapter,
        executionCtx,
      );
      if (!verses || verses.length === 0) {
        errors.push(`- ${version.shortName}: ${book.names.en} ${chapter} was not found.`);
        continue;
      }

      const end = endFromReference ?? verses.length;
      if (start < 1 || start > verses.length || end > verses.length || end < start) {
        errors.push(
          `- ${version.shortName}: requested verses are outside ${book.names.en} ${chapter}.`,
        );
        continue;
      }

      const selected = verses.slice(start - 1, end);
      // Cada versão com o nome do livro no próprio idioma: "Salmos" na NVA,
      // "Psalms" na BSB.
      const name = bookNameForVersion(book, version);
      const ref =
        verseStart === undefined
          ? `${name} ${chapter}`
          : end === start
          ? `${name} ${chapter}:${start}`
          : `${name} ${chapter}:${start}-${end}`;

      sections.push(
        [
          `### ${version.shortName} — ${version.name}`,
          `**${ref}**`,
          '',
          ...selected.map((text, index) => `**${start + index}** ${text}`),
        ].join('\n'),
      );
      shown.push(version);
    }

    if (sections.length === 0) {
      return textResult(
        [`Could not compare "${referenceInput}".`, '', ...errors].join('\n'),
        true,
      );
    }

    const output = [
      `## Comparison: ${bookNameForVersion(book, shown[0])} ${chapter}${verseStart ? `:${start}${(endFromReference ?? start) !== start ? `-${endFromReference}` : ''}` : ''}`,
      '',
      ...sections,
    ];

    // Crédito exigido pela licença de cada versão mostrada (CC BY-SA etc.).
    const credits = Array.from(
      new Set(shown.map(attributionLine).filter((l): l is string => l !== null)),
    );
    if (credits.length > 0) output.push(...credits);

    if (errors.length > 0) {
      output.push('', '## Skipped versions', '', ...errors);
    }

    return textResult(output.join('\n\n'));
  },
};
