/**
 * toc-html.ts — HTML del índice (TOC) compartido por el render y el medidor.
 *
 * Igual que Etiqueta y Cita bíblica (composite-blocks.ts): BookPage.svelte pinta el
 * trozo de índice con {@html tocChunkHtml(...)} y el motor mide el mismo HTML con
 * BrowserPreviewTextMeasurer.measureHtml. Así una entrada que ocupa dos líneas
 * reserva el alto real y el índice no se sale de la caja de texto.
 *
 * Todo el CSS va en línea.
 */

import type { BookStyleMap } from './book-styles';
import { buildBookStyleCss } from './book-styles';
import type { TocEntry } from './toc-model';

/** Separación entre el título y la lista (px CSS = unidades del motor). */
export const TOC_TITLE_GAP_PX = 10;
/** Separación antes de una fila de sección (px CSS = unidades del motor). */
export const TOC_ROW_GAP_PX = 7;

type TocRowKind = 'part' | 'section' | 'heading';

/** Tipo de fila (las entradas antiguas no traen `kind`). */
export function tocRowKind(entry: { kind?: TocRowKind; level: number }): TocRowKind {
  return entry.kind ?? (entry.level > 1 ? 'heading' : 'section');
}

/**
 * Separación ANTES de una fila según su tipo: las Partes respiran más, los Títulos 2
 * van seguidos bajo su capítulo (como en el índice de un libro técnico).
 */
export function tocRowGapPx(kind: TocRowKind): number {
  return kind === 'part' ? 16 : kind === 'heading' ? 1 : TOC_ROW_GAP_PX;
}

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function tocTitleHtml(titleText: string, bookStyles: BookStyleMap): string {
  // Mismo aspecto que antes: el estilo en línea del rol Título 1 (márgenes y alineación incluidos).
  // h1: el índice va al primer nivel de los marcadores del PDF, como los capítulos.
  return `<h1 class="toc__title" style="${buildBookStyleCss(bookStyles.HEADING_1)}">${esc(titleText)}</h1>`;
}

/** Opciones de presentación del índice (de TocConfig + color de acento del libro). */
export interface TocRowOptions {
  showDotLeaders: boolean;
  labelColumn?: boolean;
  accent?: string;
}

type TocRowEntry = Pick<TocEntry, 'label' | 'pageNumberVisible' | 'level'> & Partial<Pick<TocEntry, 'kind' | 'numberLabel' | 'name'>>;

export function tocRowHtml(
  entry: TocRowEntry,
  bookStyles: BookStyleMap,
  optsOrDots: boolean | TocRowOptions,
  /** Separación antes de la fila (la pone el trozo; al medir una fila sola, 0). */
  marginTopPx = 0,
): string {
  const opts: TocRowOptions = typeof optsOrDots === 'boolean' ? { showDotLeaders: optsOrDots } : optsOrDots;
  const accent = opts.accent ?? '#C8642A';
  const css = buildBookStyleCss(bookStyles.TOC_ENTRY, { includeMargins: false, includeMaxWidth: false });
  const kind = tocRowKind(entry);
  const LABEL_COL = '22mm';
  let indent = '';
  let extra = '';
  let text = esc(entry.label);
  if (kind === 'part') {
    extra = `font-weight:700;text-transform:uppercase;letter-spacing:0.08em;color:${accent};`
      + 'padding-bottom:1mm;border-bottom:0.8pt solid rgba(0,0,0,0.12);';
    text = entry.numberLabel ? `<span style="opacity:0.85;margin-right:2mm">${esc(entry.numberLabel)}</span>${esc(entry.name ?? entry.label)}` : esc(entry.name ?? entry.label);
  } else if (kind === 'section') {
    extra = 'font-weight:700;';
    if (opts.labelColumn) text = esc(entry.name ?? entry.label);
  } else {
    indent = `padding-left:${opts.labelColumn ? LABEL_COL : `${Math.max(1, entry.level - 1) * 1.4}em`};`;
    extra = 'font-weight:400;font-size:0.9em;opacity:0.85;';
  }
  const filler = opts.showDotLeaders
    ? '<span class="toc__dots" aria-hidden="true" style="flex:1;min-width:1.5em;border-bottom:1px dotted rgba(0,0,0,0.45);transform:translateY(-2px)"></span>'
    : '<span class="toc__gap" aria-hidden="true" style="flex:1"></span>';
  // Columna de etiqueta como elemento flexible propio: si el nombre ocupa dos renglones,
  // el segundo queda alineado con el nombre y no bajo la etiqueta.
  const labelCol = kind === 'section' && opts.labelColumn
    ? `<span class="toc__num" style="flex:0 0 ${LABEL_COL};margin-right:-8px;color:${accent};font-size:0.88em">${esc(entry.numberLabel ?? '')}</span>`
    : '';
  const mt = marginTopPx ? `margin-top:${marginTopPx}px;` : '';
  return `<div class="toc__row toc__row--${kind}" style="${css};display:flex;align-items:baseline;gap:8px;${mt}${indent}${extra}">`
    + labelCol
    + `<span class="toc__label" style="min-width:0">${text}</span>`
    + filler
    + `<span class="toc__page" style="min-width:1.8em;text-align:right;font-variant-numeric:tabular-nums">${esc(entry.pageNumberVisible ?? '')}</span>`
    + `</div>`;
}

/** Trozo de índice tal como se pinta en una página. */
export function tocChunkHtml(
  entries: TocRowEntry[],
  opts: { showTitle: boolean; titleText: string; showDotLeaders: boolean; labelColumn?: boolean; accent?: string },
  bookStyles: BookStyleMap,
): string {
  const title = opts.showTitle ? tocTitleHtml(opts.titleText, bookStyles) : '';
  const rows = entries.map((e, i) => tocRowHtml(e, bookStyles, opts, i === 0 ? 0 : tocRowGapPx(tocRowKind(e)))).join('');
  const list = entries.length
    ? `<div class="toc__list" style="display:flex;flex-direction:column">${rows}</div>`
    : '';
  return `<section class="toc" style="display:flex;flex-direction:column;gap:${TOC_TITLE_GAP_PX}px">${title}${list}</section>`;
}
