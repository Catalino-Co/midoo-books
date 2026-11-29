/**
 * part-html.ts — página de Parte (sección PART) y título de capítulo partido.
 *
 * Parte: página entera a sangre con «PARTE I», título, subtítulo y la lista de los
 * capítulos que contiene (calculada por el motor hasta la siguiente Parte). No ocupa
 * flujo: es una composición de página completa, sin cabecera ni folio.
 *
 * Título de capítulo partido: un Título 1 «Capítulo 9 — Índices con criterio» se pinta
 * como etiqueta «CAPÍTULO 9» + nombre + filete (si Maqueta → Cajas, tablas y figuras
 * lo pide). El motor lo mide con el mismo HTML (measureHtml).
 */

import type { BookStyleDefinition } from './book-styles';
import { buildBookStyleCss } from './book-styles';
import { textBaseCss } from './block-render-css';
import { inlinePlainText, renderInlineHtml } from './inline-markdown';
import type { ComponentsConfig } from './components-config';

/** Texto que solo existe para los marcadores del PDF: transparente, sin ocupar sitio. */
const PDF_ONLY_SEP = 'position:absolute;left:0;top:0;color:transparent;white-space:pre;font-size:1px;line-height:1px;pointer-events:none;user-select:none';

export interface PartPageData {
  label: string | null;
  title: string;
  subtitle: string;
  chapters: { label: string | null; name: string }[];
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * HTML de la página de Parte, posicionado sobre la hoja completa (incluido el sangrado).
 * `box` = caja de texto en mm (para alinear el contenido con el resto del libro).
 */
export function partPageHtml(
  data: PartPageData,
  config: ComponentsConfig,
  opts: { sheetHeightMm: number; leftMm: number; rightMm: number; headingFont: string | null; bodyFont: string },
): string {
  const c = config.parts;
  const head = (opts.headingFont || opts.bodyFont).replace(/"/g, "'");
  const body = opts.bodyFont.replace(/"/g, "'");
  const top = Math.round(opts.sheetHeightMm * 0.245);
  const items = data.chapters.map(ch =>
    `<li style="display:flex;gap:4mm;padding:2.6mm 0;border-bottom:0.8pt solid ${c.rule};font-family:${head};font-size:10pt;line-height:1.3">`
    + (ch.label ? `<span style="flex:0 0 28mm;color:${c.labelColor};font-weight:700;font-size:8.5pt;letter-spacing:0.08em;text-transform:uppercase">${esc(ch.label)}</span>` : '')
    + `<span style="color:${c.listText}">${renderInlineHtml(ch.name)}</span></li>`).join('');
  return `<div class="part-page" style="position:absolute;inset:0;background:${c.background};overflow:hidden">`
    + `<div style="position:absolute;left:${opts.leftMm}mm;right:${opts.rightMm}mm;top:${top}mm">`
    + (data.label ? `<div style="font-family:${head};font-size:10pt;letter-spacing:0.3em;text-transform:uppercase;color:${c.labelColor};font-weight:700">${esc(data.label)}</div>` : '')
    + `<h1${data.label ? ` aria-label="${esc(`${data.label} — ${inlinePlainText(data.title)}`)}"` : ''} style="position:relative;font-family:${head};color:${c.titleColor};font-size:30pt;font-weight:800;line-height:1.08;margin:5mm 0 4mm;border:none">${data.label ? `<span style="${PDF_ONLY_SEP}">${esc(data.label)} — </span>` : ''}${renderInlineHtml(data.title)}</h1>`
    + (data.subtitle ? `<p style="font-family:${body};font-style:italic;color:${c.subtitleColor};font-size:12pt;line-height:1.4;margin:0">${renderInlineHtml(data.subtitle)}</p>` : '')
    + (items ? `<ul style="list-style:none;padding:0;margin:14mm 0 0;border-top:0.8pt solid ${c.rule}">${items}</ul>` : '')
    + `</div>`
    + `<div style="position:absolute;left:0;right:0;bottom:0;height:2mm;background:${c.accent}"></div>`
    + `</div>`;
}

/**
 * Título de capítulo partido: etiqueta + nombre + filete (mismo HTML para medir y pintar).
 * Sin etiqueta («Sobre el autor», «Cómo leer este libro») queda el nombre con el filete.
 */
export function splitChapterTitleHtml(
  label: string,
  name: string,
  style: BookStyleDefinition,
  config: ComponentsConfig,
  headingFont: string | null,
): string {
  const h = config.headings;
  const css = buildBookStyleCss({ ...style, textTransform: 'none' });
  const labelFont = headingFont ? `font-family:${headingFont.replace(/"/g, "'")};` : '';
  const rule = (pad: string) => (h.rule ? `border-bottom:2.5pt solid ${h.ruleColor};padding-bottom:${pad}` : '');
  if (!label) {
    return `<h1 style="position:relative;${textBaseCss()};${css};${rule('4mm')}">`
      + `<span style="display:block">${renderInlineHtml(name)}</span></h1>`;
  }
  // aria-label: los lectores de pantalla leen «Capítulo 9 — Índices con criterio».
  return `<h1 aria-label="${esc(`${label} — ${inlinePlainText(name)}`)}" style="position:relative;${textBaseCss()};${css};${rule('5mm')}">`
    + `<span style="display:block;${labelFont}font-size:0.43em;font-weight:600;letter-spacing:0.18em;text-transform:uppercase;color:${h.labelColor};margin-bottom:3mm;line-height:1.2">${esc(label)}</span>`
    // Separador pintado en transparente y fuera del flujo: los marcadores del PDF (que
    // salen del texto pintado) leen «CAPÍTULO 9 — Índices…» sin cambiar la maqueta.
    + `<span style="${PDF_ONLY_SEP}"> — </span>`
    + `<span style="display:block">${renderInlineHtml(name)}</span></h1>`;
}
