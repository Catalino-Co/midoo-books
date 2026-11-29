/**
 * callout-html.ts — bloque Caja (CALLOUT): «Nota», «Cuidado», «Regla»…
 *
 * Bloque: el texto es Markdown (párrafos separados por una línea en blanco, listas,
 * bloques ``` de código y formato en línea); `contentJson` = { kind, label? }.
 * El aspecto de cada tipo sale de la configuración del libro (components-config.ts).
 *
 * Como en el resto de bloques compuestos, BookPage pinta con {@html calloutHtml(...)}
 * y el motor mide el mismo HTML (measureHtmlParts: alto total, de la etiqueta y de
 * cada parte del cuerpo). Una caja no se parte entre páginas salvo que sea más alta
 * que una página: entonces se parte entre partes (párrafo, lista, código) y la
 * etiqueta solo va en el primer trozo.
 */

import type { BookStyleDefinition, BookStyleMap } from './book-styles';
import { buildBookStyleCss } from './book-styles';
import { textBaseCss } from './block-render-css';
import { renderInlineHtml } from './inline-markdown';
import { looksLikeListMarkdown, parseListMarkdown, type ListItem } from './list-model';
import { listHtml } from './list-html';
import { codeContentFromFenceInfo, type CodeBlockContent, type CodeConfig } from './code-content';
import { codeBlockHtml, codeLinesHtml } from './code-html';
import { calloutStyleFor, normalizeCalloutKind, type ComponentsConfig } from './components-config';

// ─── Contenido del bloque ────────────────────────────────────────────────────

export interface CalloutBlockContent {
  kind: string;
  /** Etiqueta propia del bloque ('' = la del tipo). */
  label: string;
}

export function parseCalloutContent(json: string | null | undefined): CalloutBlockContent {
  let o: Record<string, unknown> = {};
  if (json?.trim()) {
    try {
      const v = JSON.parse(json) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
    } catch { /* noop */ }
  }
  return {
    kind: normalizeCalloutKind(typeof o.kind === 'string' ? o.kind : 'nota'),
    label: typeof o.label === 'string' ? o.label.trim().slice(0, 60) : '',
  };
}

export function serializeCalloutContent(c: CalloutBlockContent): string {
  return JSON.stringify({ kind: c.kind, label: c.label });
}

// ─── Cuerpo ──────────────────────────────────────────────────────────────────

export type CalloutPart =
  | { type: 'p'; text: string }
  | { type: 'list'; items: ListItem[] }
  | { type: 'code'; code: string; content: CodeBlockContent };

const LIST_LINE = /^\s*(?:[-*+]|\d{1,9}[.)])\s+/;

/** Partes del cuerpo: párrafos, listas y bloques de código, en orden. */
export function parseCalloutBody(md: string): CalloutPart[] {
  const parts: CalloutPart[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let buf: string[] = [];
  const flushText = () => {
    // Un trozo de texto puede mezclar renglones de párrafo y una lista sin línea en blanco.
    let para: string[] = [];
    let list: string[] = [];
    const flushPara = () => { if (para.length) parts.push({ type: 'p', text: para.join(' ').trim() }); para = []; };
    const flushList = () => { if (list.length) parts.push({ type: 'list', items: parseListMarkdown(list.join('\n')) }); list = []; };
    for (const l of buf) {
      if (LIST_LINE.test(l) || (list.length && /^\s+\S/.test(l))) { flushPara(); list.push(l); }
      else { flushList(); para.push(l.trim()); }
    }
    flushPara();
    flushList();
    buf = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const fence = l.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      flushText();
      const marker = fence[1]!;
      const code: string[] = [];
      for (i++; i < lines.length && !lines[i]!.trim().startsWith(marker); i++) code.push(lines[i]!);
      parts.push({ type: 'code', code: code.join('\n'), content: codeContentFromFenceInfo(fence[2] ?? '') });
      continue;
    }
    if (l.trim() === '') { flushText(); continue; }
    buf.push(l);
  }
  flushText();
  return parts.filter(p => p.type !== 'p' || p.text);
}

// ─── HTML ────────────────────────────────────────────────────────────────────

const PT_TO_PX = 96 / 72;

/** Separación entre partes del cuerpo (px CSS = unidades del motor). */
export function calloutPartGapPx(style: BookStyleDefinition): number {
  return Math.round(style.fontSize * 0.55 * PT_TO_PX * 100) / 100;
}

export interface CalloutHtmlOptions {
  config: ComponentsConfig;
  /** Rol «Caja» (cuerpo, interlineado, márgenes). */
  style: BookStyleDefinition;
  bookStyles: BookStyleMap;
  codeConfig: CodeConfig;
  /** Cuerpo del código dentro de la caja (pt, ya ajustado al ancho). */
  codeFontPt: number;
  /** Familia de las etiquetas (LayoutSettings.headingFontFamily) o null. */
  labelFontFamily: string | null;
  /** Partes [start, end) de esta colocación. */
  start: number;
  end: number;
}

function partHtml(part: CalloutPart, o: CalloutHtmlOptions, textColor: string | null): string {
  switch (part.type) {
    case 'p':
      return `<p style="${textBaseCss()};margin:0">${renderInlineHtml(part.text)}</p>`;
    case 'list':
      return listHtml(part.items, { start: 0, end: part.items.length }, { ...o.style, marginTop: 0, marginBottom: 0, color: textColor });
    case 'code': {
      const lines = codeLinesHtml(part.code, part.content, o.codeConfig);
      return codeBlockHtml(lines, {
        variant: part.content.variant, config: o.codeConfig, style: { ...o.bookStyles.CODE, marginTop: 0, marginBottom: 0 },
        fontPt: o.codeFontPt, start: 0, end: lines.length, total: lines.length,
      });
    }
  }
}

/** Caja completa o el trozo [start, end) de sus partes. */
export function calloutHtml(parts: CalloutPart[], content: CalloutBlockContent, o: CalloutHtmlOptions): string {
  const k = calloutStyleFor(o.config, content.kind);
  const first = o.start === 0;
  const last = o.end >= parts.length;
  const textColor = k.text;
  const thin = '0.8pt solid #D5DEE7';
  let border: string;
  switch (k.style) {
    case 'box': border = `border:${thin};border-left:3pt solid ${k.border};border-radius:0 3pt 3pt 0`; break;
    case 'top': border = `border:${thin};border-top:3pt solid ${k.border};border-radius:3pt`; break;
    default: border = `border-left:3pt solid ${k.border};border-radius:0 3pt 3pt 0`;
  }
  // Un trozo que sigue en la página siguiente no lleva borde inferior redondeado ni
  // el filete superior repetido (estilo «top»).
  if (!first && k.style === 'top') border += ';border-top-width:0.8pt';
  const fontCss = buildBookStyleCss({
    ...o.style,
    marginTop: first ? o.style.marginTop : 0,
    marginBottom: last ? o.style.marginBottom : 0,
    color: textColor ?? o.style.color,
  });
  const box = [
    textBaseCss(), fontCss, 'display:block', 'box-sizing:border-box',
    `background:${k.background}`, border,
    'padding:3mm 4mm 2.4mm 4.2mm',
  ].join(';');
  const labelText = content.label || k.label;
  const labelFont = (o.labelFontFamily || 'inherit').replace(/"/g, "'");
  const label = first && labelText
    ? `<div class="co-label" style="display:block;padding:0 0 1.6mm;margin:0;font-family:${labelFont};font-size:7.2pt;`
      + `font-weight:700;line-height:1.2;letter-spacing:0.14em;text-transform:uppercase;color:${k.labelColor};text-align:left">`
      + `${renderInlineHtml(labelText)}</div>`
    : '';
  const gap = calloutPartGapPx(o.style);
  let inner = '';
  for (let i = o.start; i < o.end; i++) {
    inner += `<div class="cp" style="display:flow-root;margin-top:${i === o.start ? 0 : gap}px">${partHtml(parts[i]!, o, textColor)}</div>`;
  }
  return `<div class="callout callout--${content.kind}" style="${box}">${label}${inner}</div>`;
}
