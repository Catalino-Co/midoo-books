/**
 * section-structure.ts — datos de estructura de una sección (en `settingsJson`).
 *
 *   label        «Capítulo 9», «Anexo C», «Parte I». Si está vacío se deduce del título
 *                cuando tiene la forma «Capítulo 9 — Índices con criterio».
 *   subtitle     Subtítulo de una Parte (página separadora).
 *   h2StartsPage Cada Título 2 de la sección empieza en página nueva (solucionarios).
 *   tocHeadings  Los Títulos 2 de la sección van al índice (false = no; p. ej. glosario).
 *   contentAtBottom Todo el contenido de la sección va anclado al pie de la página
 *                (página legal, colofón): equivale a «Anclar al pie» en cada bloque.
 *
 * Se guarda junto a los ajustes visuales de page-decoration.ts sin pisarlos.
 */

import type { DocumentSection, SectionType } from '$lib/core/domain/section';
import type { DocumentBlock } from '$lib/core/domain/block';

export interface SectionStructure {
  label: string;
  subtitle: string;
  h2StartsPage: boolean;
  tocHeadings: boolean;
  /** undefined al escribir = no tocar el valor guardado. */
  contentAtBottom?: boolean;
}

function parseObject(json: string | null | undefined): Record<string, unknown> {
  if (!json?.trim()) return {};
  try {
    const o = JSON.parse(json) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parseSectionStructure(settingsJson: string | null | undefined): SectionStructure {
  const o = parseObject(settingsJson);
  return {
    label: typeof o.label === 'string' ? o.label.trim().slice(0, 60) : '',
    subtitle: typeof o.subtitle === 'string' ? o.subtitle.trim().slice(0, 300) : '',
    h2StartsPage: o.h2StartsPage === true,
    tocHeadings: o.tocHeadings !== false,
    contentAtBottom: o.contentBottom === true,
  };
}

/** ¿La sección ancla todo su contenido al pie de la página? */
export function sectionContentAtBottom(section: Pick<DocumentSection, 'settingsJson'> | null | undefined): boolean {
  return !!section && parseObject(section.settingsJson).contentBottom === true;
}

/** Escribe la estructura en settingsJson conservando las demás claves. */
export function mergeSectionStructure(settingsJson: string | null | undefined, s: SectionStructure): string | null {
  const root = parseObject(settingsJson);
  const set = (k: string, v: unknown, keep: boolean) => { if (keep) root[k] = v; else delete root[k]; };
  set('label', s.label.trim(), !!s.label.trim());
  set('subtitle', s.subtitle.trim(), !!s.subtitle.trim());
  set('h2StartsPage', true, s.h2StartsPage);
  set('tocHeadings', false, !s.tocHeadings);
  if (s.contentAtBottom !== undefined) set('contentBottom', true, s.contentAtBottom);
  return Object.keys(root).length ? JSON.stringify(root) : null;
}

const LABELED = /^\s*((?:cap[ií]tulo|chapter|anexo|ap[eé]ndice|appendix|parte|part|lecci[oó]n|lesson|unidad|m[oó]dulo)\s+[0-9A-Za-zÁÉÍÓÚ]+)\s*[—–:\-]\s*(.+)$/i;

/** «Capítulo 9 — Índices con criterio» → { label: 'Capítulo 9', name: 'Índices con criterio' }. */
export function splitLabeledTitle(text: string): { label: string; name: string } | null {
  const m = text.match(LABELED);
  return m ? { label: m[1]!.trim(), name: m[2]!.trim() } : null;
}

/** Etiqueta y nombre de una sección (etiqueta propia > deducida del título). */
export function sectionLabelParts(section: Pick<DocumentSection, 'title' | 'settingsJson'>): { label: string | null; name: string } {
  const explicit = parseSectionStructure(section.settingsJson).label;
  const split = splitLabeledTitle(section.title);
  if (explicit) return { label: explicit, name: split && split.label.toLowerCase() === explicit.toLowerCase() ? split.name : section.title.trim() };
  return split ? split : { label: null, name: section.title.trim() };
}

/**
 * Título 1 en estilo «partido» (components_config.headings.chapterStyle = 'split'):
 * «Capítulo 9 — Nombre» → etiqueta + nombre; un Título 1 sin etiqueta que abre la
 * sección («Sobre el autor») → solo nombre con filete. null = título normal (portadas,
 * Títulos 1 en medio de una sección). Lo usan el motor y BookPage: misma decisión.
 */
export function splitTitleParts(
  block: Pick<DocumentBlock, 'blockType' | 'contentText' | 'orderIndex'>,
  sectionType: SectionType | null | undefined,
): { label: string; name: string } | null {
  if (block.blockType !== 'HEADING_1') return null;
  if (sectionType === 'COVER' || sectionType === 'BACK_COVER' || sectionType === 'TITLE_PAGE') return null;
  const parts = splitLabeledTitle(block.contentText);
  if (parts) return parts;
  return block.orderIndex === 0 && block.contentText.trim() ? { label: '', name: block.contentText.trim() } : null;
}
