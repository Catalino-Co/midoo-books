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
/** Separación entre filas (px CSS = unidades del motor). */
export const TOC_ROW_GAP_PX = 7;

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function tocTitleHtml(titleText: string, bookStyles: BookStyleMap): string {
  // Mismo aspecto que antes: el estilo en línea del rol Título 1 (márgenes y alineación incluidos).
  return `<h2 class="toc__title" style="${buildBookStyleCss(bookStyles.HEADING_1)}">${esc(titleText)}</h2>`;
}

export function tocRowHtml(
  entry: Pick<TocEntry, 'label' | 'pageNumberVisible' | 'level'>,
  bookStyles: BookStyleMap,
  showDotLeaders: boolean,
): string {
  const css = buildBookStyleCss(bookStyles.TOC_ENTRY, { includeMargins: false, includeMaxWidth: false });
  const indent = entry.level > 1 ? `padding-left:${(entry.level - 1) * 1.4}em;` : '';
  const filler = showDotLeaders
    ? '<span class="toc__dots" aria-hidden="true" style="flex:1;min-width:1.5em;border-bottom:1px dotted rgba(0,0,0,0.45);transform:translateY(-2px)"></span>'
    : '<span class="toc__gap" aria-hidden="true" style="flex:1"></span>';
  return `<div class="toc__row" style="${css};display:flex;align-items:baseline;gap:8px;${indent}">`
    + `<span class="toc__label" style="min-width:0">${esc(entry.label)}</span>`
    + filler
    + `<span class="toc__page" style="min-width:1.8em;text-align:right;font-variant-numeric:tabular-nums">${esc(entry.pageNumberVisible ?? '')}</span>`
    + `</div>`;
}

/** Trozo de índice tal como se pinta en una página. */
export function tocChunkHtml(
  entries: Pick<TocEntry, 'label' | 'pageNumberVisible' | 'level'>[],
  opts: { showTitle: boolean; titleText: string; showDotLeaders: boolean },
  bookStyles: BookStyleMap,
): string {
  const title = opts.showTitle ? tocTitleHtml(opts.titleText, bookStyles) : '';
  const rows = entries.map(e => tocRowHtml(e, bookStyles, opts.showDotLeaders)).join('');
  const list = entries.length
    ? `<div class="toc__list" style="display:flex;flex-direction:column;gap:${TOC_ROW_GAP_PX}px">${rows}</div>`
    : '';
  return `<section class="toc" style="display:flex;flex-direction:column;gap:${TOC_TITLE_GAP_PX}px">${title}${list}</section>`;
}
