/**
 * list-html.ts — HTML del bloque Lista, compartido por el render y el medidor.
 *
 * Como en toc-html.ts y composite-blocks.ts: BookPage pinta con {@html listHtml(...)}
 * y el motor mide el mismo HTML (measureHtml). Una lista se puede partir entre
 * páginas por elementos: el motor mide cada elemento por separado y suma
 * alto + separación (LIST_ITEM_GAP) + márgenes de la lista.
 *
 * Todo el CSS va en línea.
 */

import type { BookStyleDefinition } from './book-styles';
import { buildBookStyleCss } from './book-styles';
import { textBaseCss } from './block-render-css';
import { renderInlineHtml } from './inline-markdown';
import { listMarkerText, type ListItem } from './list-model';

const PT_TO_PX = 96 / 72;

/** Separación entre elementos, en px CSS (= unidades del motor). */
export function listItemGapPx(style: BookStyleDefinition): number {
  return Math.round(style.fontSize * 0.28 * PT_TO_PX * 100) / 100;
}

/** Sangría por nivel (em del rol). */
const LEVEL_INDENT_EM = 1.5;

function markerHtml(item: ListItem): string {
  if (item.kind === 'task') {
    const tick = item.checked
      ? '<span style="position:absolute;left:0.12em;top:-0.18em;font-size:0.95em;line-height:1">✓</span>'
      : '';
    return `<span aria-hidden="true" style="position:relative;display:inline-block;width:0.72em;height:0.72em;`
      + `border:0.08em solid currentColor;border-radius:0.12em;vertical-align:-0.06em;opacity:0.85">${tick}</span>`;
  }
  return listMarkerText(item);
}

/** Un elemento (sin márgenes de lista). `first` = sin separación superior. */
export function listItemHtml(item: ListItem, style: BookStyleDefinition, first: boolean): string {
  const gap = first ? 0 : listItemGapPx(style);
  const ordered = item.kind === 'ordered';
  return `<div class="li" style="display:flex;align-items:baseline;margin-top:${gap}px;padding-left:${item.level * LEVEL_INDENT_EM}em">`
    + `<span class="li__m" style="flex:0 0 auto;min-width:${ordered ? 1.5 : 1.15}em;padding-right:0.4em;`
    + `text-align:${ordered ? 'right' : 'left'};font-variant-numeric:tabular-nums">${markerHtml(item)}</span>`
    + `<span class="li__t" style="flex:1 1 auto;min-width:0;${textBaseCss()};text-align:inherit">${renderInlineHtml(item.text)}</span>`
    + `</div>`;
}

export interface ListRange {
  start: number;
  end: number;
}

/**
 * Trozo [start, end) de la lista. El margen superior del rol solo va en el trozo que
 * empieza la lista y el inferior en el que la termina.
 */
export function listHtml(items: ListItem[], range: ListRange, style: BookStyleDefinition): string {
  const css = buildBookStyleCss({
    ...style,
    marginTop: range.start === 0 ? style.marginTop : 0,
    marginBottom: range.end >= items.length ? style.marginBottom : 0,
  });
  let inner = '';
  for (let i = range.start; i < range.end; i++) inner += listItemHtml(items[i]!, style, i === range.start);
  return `<div class="list" role="list" style="${textBaseCss()};${css}">${inner}</div>`;
}

/** Un elemento solo, con la tipografía de la lista y sin márgenes (para medir). */
export function listItemAloneHtml(item: ListItem, style: BookStyleDefinition): string {
  const css = buildBookStyleCss({ ...style, marginTop: 0, marginBottom: 0 });
  return `<div class="list" style="${textBaseCss()};${css}">${listItemHtml(item, style, true)}</div>`;
}

/** Márgenes de la lista entera en px CSS. */
export function listMarginsPx(style: BookStyleDefinition): { top: number; bottom: number } {
  return { top: style.marginTop * PT_TO_PX, bottom: style.marginBottom * PT_TO_PX };
}
