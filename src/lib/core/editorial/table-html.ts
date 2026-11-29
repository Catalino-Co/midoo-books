/**
 * table-html.ts — bloque Tabla (TABLE).
 *
 * Bloque: el texto es una tabla en Markdown (| a | b |, con la fila |---|---| y
 * alineación :--- / :---: / ---:); `contentJson` = { caption, compact }.
 *
 * Las columnas tienen anchos fijos calculados una vez a partir del contenido de toda
 * la tabla (table-layout: fixed). Así, cuando la tabla se parte entre páginas, cada
 * trozo conserva los mismos anchos y las filas miden lo mismo que al medirlas juntas.
 * La cabecera se repite en cada trozo. El motor mide con measureHtmlParts('tr, .tbl-cap').
 */

import { marked, type Tokens } from 'marked';
import type { BookStyleDefinition } from './book-styles';
import { buildBookStyleCss } from './book-styles';
import { textBaseCss } from './block-render-css';
import { inlinePlainText, renderInlineHtml } from './inline-markdown';
import type { ComponentsConfig } from './components-config';

export type CellAlign = 'left' | 'center' | 'right';

export interface TableModel {
  header: string[];
  align: CellAlign[];
  rows: string[][];
}

export interface TableBlockContent {
  caption: string;
  /** auto: letra compacta con 4 columnas o más · yes · no. */
  compact: 'auto' | 'yes' | 'no';
}

export function parseTableContent(json: string | null | undefined): TableBlockContent {
  let o: Record<string, unknown> = {};
  if (json?.trim()) {
    try {
      const v = JSON.parse(json) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
    } catch { /* noop */ }
  }
  return {
    caption: typeof o.caption === 'string' ? o.caption : '',
    compact: o.compact === 'yes' || o.compact === 'no' ? o.compact : 'auto',
  };
}

export function serializeTableContent(c: TableBlockContent): string {
  return JSON.stringify({ caption: c.caption, compact: c.compact });
}

const tableCache = new Map<string, TableModel>();

/** Lee una tabla Markdown (con el lexer de marked). Si no es una tabla válida, una fila por renglón. */
export function parseTableMarkdown(src: string): TableModel {
  const hit = tableCache.get(src);
  if (hit) return hit;
  let model: TableModel | null = null;
  try {
    const tok = (marked.lexer(src.trim()) as Tokens.Generic[]).find(t => t.type === 'table') as Tokens.Table | undefined;
    if (tok) {
      model = {
        header: tok.header.map(c => c.text.trim()),
        align: tok.align.map(a => (a === 'center' || a === 'right' ? a : 'left')),
        rows: tok.rows.map(r => r.map(c => c.text.trim())),
      };
    }
  } catch { /* noop */ }
  if (!model) {
    const lines = src.split('\n').map(l => l.trim()).filter(Boolean)
      .filter(l => !/^\|?\s*:?-{2,}/.test(l))
      .map(l => l.replace(/^\||\|$/g, '').split('|').map(c => c.trim()));
    const width = Math.max(1, ...lines.map(l => l.length));
    const pad = (r: string[]) => [...r, ...Array(Math.max(0, width - r.length)).fill('')];
    model = { header: pad(lines[0] ?? ['']), align: Array(width).fill('left'), rows: lines.slice(1).map(pad) };
  }
  if (tableCache.size > 2000) tableCache.clear();
  tableCache.set(src, model);
  return model;
}

/** Tabla → Markdown normalizado (para exportar y para el editor). */
export function serializeTableMarkdown(t: TableModel): string {
  const esc = (s: string) => s.replace(/\|/g, '\\|');
  const sep = t.align.map(a => (a === 'center' ? ':---:' : a === 'right' ? '---:' : '---'));
  return [
    `| ${t.header.map(esc).join(' | ')} |`,
    `| ${sep.join(' | ')} |`,
    ...t.rows.map(r => `| ${r.map(esc).join(' | ')} |`),
  ].join('\n');
}

/** Anchos de columna en %, según el contenido (con topes para que nada quede ilegible). */
export function columnWidths(t: TableModel): number[] {
  const n = Math.max(1, t.header.length);
  const weight = Array.from({ length: n }, (_, i) => {
    const cells = [t.header[i] ?? '', ...t.rows.map(r => r[i] ?? '')].map(c => inlinePlainText(c));
    const longest = Math.max(...cells.map(c => c.length));
    const avg = cells.reduce((a, c) => a + c.length, 0) / cells.length;
    const longestWord = Math.max(...cells.map(c => Math.max(0, ...c.split(/\s+/).map(w => w.length))));
    // Mezcla de media y máximo: las columnas de texto largo crecen, sin aplastar las cortas.
    return Math.max(longestWord * 0.9, Math.min(60, 0.6 * avg + 0.4 * longest), 4);
  });
  const sum = weight.reduce((a, b) => a + b, 0);
  return weight.map(w => Math.round((w / sum) * 1000) / 10);
}

export interface TableHtmlOptions {
  config: ComponentsConfig;
  /** Rol «Tabla». */
  style: BookStyleDefinition;
  content: TableBlockContent;
  labelFontFamily: string | null;
  /** Filas [start, end) de esta colocación (sin contar la cabecera, que siempre va). */
  start: number;
  end: number;
}

export function isCompactTable(t: TableModel, content: TableBlockContent): boolean {
  return content.compact === 'yes' || (content.compact === 'auto' && t.header.length >= 4);
}

export function tableHtml(t: TableModel, o: TableHtmlOptions): string {
  const c = o.config.table;
  const first = o.start === 0;
  const last = o.end >= t.rows.length;
  const compact = isCompactTable(t, o.content);
  const fontPt = compact ? Math.round(o.style.fontSize * 0.92 * 10) / 10 : o.style.fontSize;
  const wrap = buildBookStyleCss({
    ...o.style,
    fontSize: fontPt,
    marginTop: first ? o.style.marginTop : 0,
    marginBottom: last ? o.style.marginBottom : 0,
  });
  const widths = columnWidths(t);
  const cols = widths.map(w => `<col style="width:${w}%">`).join('');
  const headFont = (o.labelFontFamily || 'inherit').replace(/"/g, "'");
  const cell = 'padding:1.4mm 2mm;vertical-align:top;overflow-wrap:anywhere;hyphens:manual';
  const th = t.header.map((h, i) =>
    `<th style="${cell};vertical-align:bottom;text-align:${t.align[i] ?? 'left'};background:${c.headerBackground};`
    + `color:${c.headerColor};font-family:${headFont};font-weight:700;font-size:0.92em">${renderInlineHtml(h)}</th>`).join('');
  let body = '';
  for (let r = o.start; r < o.end; r++) {
    const bg = c.stripe && r % 2 === 1 ? `background:${c.stripe};` : '';
    const tds = t.header.map((_, i) =>
      `<td style="${cell};${bg}text-align:${t.align[i] ?? 'left'};border-bottom:0.6pt solid ${c.rule}">${renderInlineHtml(t.rows[r]?.[i] ?? '')}</td>`).join('');
    body += `<tr>${tds}</tr>`;
  }
  const caption = last && o.content.caption.trim()
    ? `<div class="tbl-cap" style="display:block;margin:0;padding-top:1.4mm;font-size:0.9em;line-height:1.35;opacity:0.75;text-align:left">${renderInlineHtml(o.content.caption.trim())}</div>`
    : '';
  return `<div class="tbl" style="${textBaseCss()};${wrap};display:block">`
    + `<table style="width:100%;border-collapse:collapse;table-layout:fixed;margin:0">`
    + `<colgroup>${cols}</colgroup><thead><tr>${th}</tr></thead><tbody>${body}</tbody></table>${caption}</div>`;
}
