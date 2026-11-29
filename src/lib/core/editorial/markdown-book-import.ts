/**
 * PARTE 6B — Segmentación de manuscrito Markdown por `#` y conversión a borradores
 * de sección + bloques. Reutiliza `parseMarkdownToBlockDrafts` (6A) para el cuerpo.
 */

import type { SectionType } from '$lib/core/domain/section';
import type { BlockType } from '$lib/core/domain/block';
import {
  parseMarkdownToBlockDrafts,
  stripPandocAttributes,
  validateMarkdownForImport,
  type MarkdownBlockDraft,
} from './markdown-to-blocks';
import { inferSectionTypeFromTitle } from './section-title-heuristic';
import { inlinePlainText } from './inline-markdown';
import { mergeSectionStructure } from './section-structure';
import { blockTypeLabel } from './block-type-catalog';

/** Línea de título de sección: un solo `#` ATX, sin duplicar el título como bloque H1. */
const TOP_LEVEL_H1 = /^#\s+(?!#)\s*(.*)$/;

export interface MarkdownBookSectionDraft {
  title:         string;
  sectionType:   SectionType;
  bodyMarkdown:  string;
  blockDrafts:   MarkdownBlockDraft[];
  /** Ajustes de la sección (p. ej. subtítulo de una Parte). */
  settingsJson?: string | null;
}

export interface MarkdownBookImportOptions {
  /**
   * Añadir el título de cada sección como Título 1 al principio (visible en la página).
   * No se añade en portadas, índice ni Partes (la Parte ya muestra su título), ni si
   * la sección ya empieza con un Título 1.
   */
  titleBlocks?: boolean;
  /** Conservar `<!-- DIAGRAMA: … -->` (importador de proyecto). */
  keepDiagramHints?: boolean;
}

const NO_TITLE_BLOCK = new Set<SectionType>(['COVER', 'BACK_COVER', 'BLANK', 'TOC', 'PART', 'TITLE_PAGE']);

export interface BookMarkdownImportPreviewSectionRow {
  title:        string;
  sectionType:  SectionType;
  blockCount:   number;
}

export interface BookMarkdownImportPreview {
  sectionCount: number;
  totalBlocks:  number;
  sections:     BookMarkdownImportPreviewSectionRow[];
  /** Tipos de bloque agregados en todo el manuscrito. */
  byType: Partial<Record<BlockType, number>>;
  /** Resumen legible para la cabecera del preview. */
  summaryLine: string;
}

/**
 * Divide el manuscrito en trozos: cada `# Título` abre sección; el cuerpo va hasta el siguiente `#`.
 * Texto antes del primer `#` se antepone al cuerpo de la primera sección (sin crear sección fantasma).
 */
export function segmentMarkdownBookByH1(source: string): { title: string; body: string }[] {
  const normalized = source.replace(/\r\n/g, '\n');
  const lines        = normalized.split('\n');

  type Acc = { title: string; bodyLines: string[] };
  const segments: Acc[] = [];
  const preamble: string[] = [];
  let currentTitle: string | null = null;
  let currentBody: string[] = [];

  function flushSection(): void {
    if (currentTitle === null) return;
    segments.push({ title: currentTitle, bodyLines: currentBody });
    currentBody = [];
  }

  // Un «#» dentro de un bloque de código (comentario de bash, por ejemplo) no abre sección.
  let fence: string | null = null;
  for (const line of lines) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1]![0]!.repeat(3);
      else if (line.trim().startsWith(fence)) fence = null;
    }
    const m = fence || f ? null : line.match(TOP_LEVEL_H1);
    if (m) {
      flushSection();
      // El título de la sección es texto plano (índice, cabeceras): sin marcas de formato.
      const heading = inlinePlainText(stripPandocAttributes(m[1].trim()));
      currentTitle = heading.length > 0 ? heading : '(Sin título)';
    } else if (currentTitle === null) {
      preamble.push(line);
    } else {
      currentBody.push(line);
    }
  }
  flushSection();

  if (segments.length === 0) {
    return [];
  }

  if (preamble.length > 0) {
    const first = segments[0];
    segments[0] = {
      title:     first.title,
      bodyLines: [...preamble, ...first.bodyLines],
    };
  }

  return segments.map(s => ({
    title: s.title,
    body:  s.bodyLines.join('\n').replace(/\n+$/, ''),
  }));
}

export function validateMarkdownBookForImport(
  source: string,
): { ok: true } | { ok: false; message: string } {
  const base = validateMarkdownForImport(source);
  if (!base.ok) return base;

  const segments = segmentMarkdownBookByH1(source);
  if (segments.length === 0) {
    return {
      ok:      false,
      message:
        'No se encontró ninguna sección. Añade títulos con un solo `#` al inicio de línea (p. ej. `# Prólogo`, `# Capítulo 1`).',
    };
  }
  return { ok: true };
}

export function parseMarkdownBookToSectionDrafts(
  source: string,
  options: MarkdownBookImportOptions = {},
): MarkdownBookSectionDraft[] {
  const segments = segmentMarkdownBookByH1(source);
  return segments.map(seg => {
    const sectionType = inferSectionTypeFromTitle(seg.title);
    let blockDrafts = parseMarkdownToBlockDrafts(seg.body, { keepDiagramHints: options.keepDiagramHints });
    let settingsJson: string | null = null;
    if (sectionType === 'PART') {
      // Parte: el primer párrafo es el subtítulo; la página se compone sola.
      const sub = blockDrafts.find(b => b.blockType === 'PARAGRAPH' || b.blockType === 'CENTERED_PHRASE');
      settingsJson = mergeSectionStructure(null, {
        label: '', subtitle: sub ? inlinePlainText(sub.contentText) : '', h2StartsPage: false, tocHeadings: true,
      });
      blockDrafts = [];
    } else if (options.titleBlocks && !NO_TITLE_BLOCK.has(sectionType) && blockDrafts[0]?.blockType !== 'HEADING_1') {
      blockDrafts = [{ blockType: 'HEADING_1', contentText: seg.title.trim() }, ...blockDrafts];
    }
    return {
      title:        seg.title.trim(),
      sectionType,
      bodyMarkdown: seg.body,
      blockDrafts,
      settingsJson,
    };
  });
}

function aggregateBlockTypes(drafts: MarkdownBookSectionDraft[]): Partial<Record<BlockType, number>> {
  const byType: Partial<Record<BlockType, number>> = {};
  for (const d of drafts) {
    for (const b of d.blockDrafts) {
      byType[b.blockType] = (byType[b.blockType] ?? 0) + 1;
    }
  }
  return byType;
}

function buildBookSummaryLine(
  sectionCount: number,
  totalBlocks: number,
  byType: Partial<Record<BlockType, number>>,
): string {
  const parts = [`${sectionCount} sección(es)`, `${totalBlocks} bloque(s)`];
  const ranked = Object.entries(byType)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([ty, n]) => `${n}× ${blockTypeLabel(ty as BlockType)}`);
  if (ranked.length) parts.push(ranked.join(', '));
  return parts.join(' · ');
}

export function buildMarkdownBookImportPreview(
  drafts: MarkdownBookSectionDraft[],
): BookMarkdownImportPreview {
  const sections = drafts.map(d => ({
    title:       d.title,
    sectionType: d.sectionType,
    blockCount:  d.blockDrafts.length,
  }));
  const totalBlocks = drafts.reduce((n, d) => n + d.blockDrafts.length, 0);
  const byType = aggregateBlockTypes(drafts);
  const summaryLine = buildBookSummaryLine(drafts.length, totalBlocks, byType);
  return {
    sectionCount: drafts.length,
    totalBlocks,
    sections,
    byType,
    summaryLine,
  };
}
