/**
 * code-html.ts — HTML del bloque Código, compartido por el render y el medidor.
 *
 *   - Resaltado con highlight.js (solo los lenguajes registrados aquí, sin red).
 *   - El HTML resaltado se parte en renglones del código fuente: cada renglón es un
 *     <div class="cl"> con sangría francesa (si un renglón largo se parte, la
 *     continuación queda indentada). Así el motor puede partir el bloque entre
 *     páginas por renglones y medir cada uno.
 *   - Los colores van en estilos en línea según el tema del libro (code-content.ts).
 *
 * BookPage pinta con {@html codeBlockHtml(...)} y el motor mide el mismo HTML
 * (measureHtmlParts: alto total + alto de cada renglón).
 */

import hljs from 'highlight.js/lib/core';
import pgsql from 'highlight.js/lib/languages/pgsql';
import sql from 'highlight.js/lib/languages/sql';
import bash from 'highlight.js/lib/languages/bash';
import shell from 'highlight.js/lib/languages/shell';
import yaml from 'highlight.js/lib/languages/yaml';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import java from 'highlight.js/lib/languages/java';
import csharp from 'highlight.js/lib/languages/csharp';
import php from 'highlight.js/lib/languages/php';
import go from 'highlight.js/lib/languages/go';
import rust from 'highlight.js/lib/languages/rust';
import ini from 'highlight.js/lib/languages/ini';
import dockerfile from 'highlight.js/lib/languages/dockerfile';

import type { BookStyleDefinition } from './book-styles';
import type { CodeBlockContent, CodeConfig, CodeVariant } from './code-content';

const LANGS: [string, Parameters<typeof hljs.registerLanguage>[1]][] = [
  ['pgsql', pgsql], ['sql', sql], ['bash', bash], ['shell', shell], ['yaml', yaml], ['json', json],
  ['python', python], ['javascript', javascript], ['typescript', typescript], ['xml', xml], ['css', css],
  ['java', java], ['csharp', csharp], ['php', php], ['go', go], ['rust', rust], ['ini', ini],
  ['dockerfile', dockerfile],
];
for (const [name, def] of LANGS) if (!hljs.getLanguage(name)) hljs.registerLanguage(name, def);

/** Nombres que escribe la gente → lenguaje registrado. */
const ALIASES: Record<string, string> = {
  sql: 'pgsql', postgres: 'pgsql', postgresql: 'pgsql', plpgsql: 'pgsql', psql: 'pgsql',
  mysql: 'sql', tsql: 'sql', sqlite: 'sql',
  sh: 'bash', zsh: 'bash', console: 'shell',
  yml: 'yaml', js: 'javascript', ts: 'typescript', html: 'xml', svg: 'xml', py: 'python',
  cs: 'csharp', toml: 'ini', docker: 'dockerfile',
};

/** Lenguajes que ofrece el editor (valor → etiqueta). */
export const CODE_LANGUAGE_OPTIONS: [string, string][] = [
  ['', 'Sin resaltado'], ['sql', 'SQL / PostgreSQL'], ['bash', 'Bash / terminal'], ['yaml', 'YAML'],
  ['json', 'JSON'], ['python', 'Python'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript'],
  ['xml', 'HTML / XML'], ['css', 'CSS'], ['java', 'Java'], ['csharp', 'C#'], ['php', 'PHP'], ['go', 'Go'],
  ['rust', 'Rust'], ['ini', 'INI / TOML'], ['dockerfile', 'Dockerfile'],
];

export function resolveHighlightLanguage(language: string): string | null {
  const l = language.trim().toLowerCase();
  if (!l) return null;
  const name = ALIASES[l] ?? l;
  return hljs.getLanguage(name) ? name : null;
}

// ─── Temas ───────────────────────────────────────────────────────────────────

interface Palette {
  bg: string;
  fg: string;
  border: string | null;
  tokens: Record<string, string>;
}

const DARK: Palette = {
  bg: '#14212F',
  fg: '#E4EBF2',
  border: null,
  tokens: {
    comment: 'color:#8DA1B5;font-style:italic', quote: 'color:#8DA1B5;font-style:italic',
    keyword: 'color:#7FB8FF;font-weight:700', 'selector-tag': 'color:#7FB8FF;font-weight:700',
    type: 'color:#C9A8FF', literal: 'color:#FF9E7A', number: 'color:#FF9E7A',
    string: 'color:#F2B880', regexp: 'color:#F2B880', 'template-tag': 'color:#F2B880',
    built_in: 'color:#8EE0C3', title: 'color:#8EE0C3', section: 'color:#8EE0C3',
    variable: 'color:#E9D58C', 'template-variable': 'color:#E9D58C', attr: 'color:#E9D58C', params: 'color:#E9D58C',
    meta: 'color:#9FD0FF', symbol: 'color:#9FD0FF', name: 'color:#7FB8FF', tag: 'color:#9FD0FF',
    attribute: 'color:#E9D58C', operator: 'color:#D7E1EA', subst: 'color:#E4EBF2',
    deletion: 'color:#FF7B7B', addition: 'color:#8EE0C3',
  },
};

const LIGHT: Palette = {
  bg: '#F6F8FA',
  fg: '#1F2933',
  border: '#DCE3EA',
  tokens: {
    comment: 'color:#6A7785;font-style:italic', quote: 'color:#6A7785;font-style:italic',
    keyword: 'color:#1F4E9E;font-weight:700', 'selector-tag': 'color:#1F4E9E;font-weight:700',
    type: 'color:#7A3EB1', literal: 'color:#B5482A', number: 'color:#B5482A',
    string: 'color:#A0522D', regexp: 'color:#A0522D', 'template-tag': 'color:#A0522D',
    built_in: 'color:#0B7A5C', title: 'color:#0B7A5C', section: 'color:#0B7A5C',
    variable: 'color:#8A6D00', 'template-variable': 'color:#8A6D00', attr: 'color:#8A6D00', params: 'color:#8A6D00',
    meta: 'color:#2E5E7E', symbol: 'color:#2E5E7E', name: 'color:#1F4E9E', tag: 'color:#2E5E7E',
    attribute: 'color:#8A6D00', operator: 'color:#3A4651', subst: 'color:#1F2933',
    deletion: 'color:#B3261E', addition: 'color:#0B7A5C',
  },
};

/** Salida / resultado: fondo claro, sin resaltado. */
const OUTPUT: Palette = { bg: '#F5F7F9', fg: '#23313D', border: '#DCE3EA', tokens: {} };

function paletteFor(variant: CodeVariant, config: CodeConfig): Palette {
  if (variant === 'output') return OUTPUT;
  return config.theme === 'light' ? LIGHT : DARK;
}

// ─── Resaltado y renglones ───────────────────────────────────────────────────

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Parte HTML con <span> en renglones, cerrando y reabriendo los span en cada salto. */
export function splitHighlightedLines(html: string): string[] {
  const lines: string[] = [];
  const open: string[] = [];
  let cur = '';
  const re = /<span[^>]*>|<\/span>|\n/g;
  let last = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    cur += html.slice(last, m.index);
    last = m.index + m[0].length;
    if (m[0] === '\n') {
      cur += '</span>'.repeat(open.length);
      lines.push(cur);
      cur = open.join('');
    } else if (m[0] === '</span>') {
      open.pop();
      cur += m[0];
    } else {
      open.push(m[0]);
      cur += m[0];
    }
  }
  cur += html.slice(last);
  lines.push(cur);
  return lines;
}

function classesToStyles(lineHtml: string, palette: Palette): string {
  return lineHtml.replace(/<span class="([^"]*)">/g, (_, cls: string) => {
    for (const c of cls.split(/\s+/)) {
      const key = c.replace(/^hljs-/, '');
      const st = palette.tokens[key];
      if (st) return `<span style="${st}">`;
    }
    return '<span>';
  });
}

const linesCache = new Map<string, string[]>();
const LINES_CACHE_MAX = 4_000;

/** Renglones ya resaltados (HTML con estilos en línea), uno por renglón del código. */
export function codeLinesHtml(code: string, content: CodeBlockContent, config: CodeConfig): string[] {
  const key = `${config.theme}|${config.highlight ? 1 : 0}|${content.variant}|${content.language}|${code}`;
  const hit = linesCache.get(key);
  if (hit) return hit;
  // Tabuladores → 4 espacios (columnas estables en cualquier fuente).
  const src = code.replace(/\r\n/g, '\n').replace(/\t/g, '    ').replace(/\n+$/, '');
  const palette = paletteFor(content.variant, config);
  const lang = content.variant === 'output' || !config.highlight ? null : resolveHighlightLanguage(content.language);
  let lines: string[];
  if (lang) {
    try {
      const html = hljs.highlight(src, { language: lang, ignoreIllegals: true }).value;
      lines = splitHighlightedLines(html).map(l => classesToStyles(l, palette));
    } catch {
      lines = src.split('\n').map(escHtml);
    }
  } else {
    lines = src.split('\n').map(escHtml);
  }
  if (linesCache.size >= LINES_CACHE_MAX) linesCache.clear();
  linesCache.set(key, lines);
  return lines;
}

/** Número de renglones del código (igual que codeLinesHtml().length). */
export function codeLineCount(code: string): number {
  return code.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n').length;
}

// ─── Caja ────────────────────────────────────────────────────────────────────

/** Relleno horizontal de la caja (mm) y filete izquierdo (pt). */
export const CODE_PAD_X_MM = 3.6;
export const CODE_PAD_Y_MM = 3.2;
export const CODE_RULE_PT = 3;

/** Ancho útil para el texto del código dentro de una caja de `contentWidthMm`. */
export function codeTextWidthMm(contentWidthMm: number): number {
  return Math.max(10, contentWidthMm - 2 * CODE_PAD_X_MM - (CODE_RULE_PT * 25.4) / 72 - 0.5);
}

export interface CodeBoxOptions {
  variant: CodeVariant;
  config: CodeConfig;
  /** Estilo del rol «Código» (familia, interlineado, márgenes, color si lo hay). */
  style: BookStyleDefinition;
  /** Cuerpo efectivo en pt (ya ajustado al ancho por el motor). */
  fontPt: number;
  /** Renglones [start, end) de `lines` que van en esta caja. */
  start: number;
  end: number;
  total: number;
}

/** Cuerpo y su interlineado para la variante (la salida va un poco más pequeña). */
export function codeVariantMetrics(variant: CodeVariant, fontPt: number, lineHeight: number): { pt: number; lh: number } {
  return variant === 'output'
    ? { pt: Math.round(fontPt * 0.94 * 10) / 10, lh: Math.max(1.2, lineHeight - 0.07) }
    : { pt: fontPt, lh: lineHeight };
}

export const DEFAULT_CODE_FONT_STACK = "'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace";

/** Caja de código con los renglones [start, end). */
export function codeBlockHtml(lines: string[], o: CodeBoxOptions): string {
  const p = paletteFor(o.variant, o.config);
  const { pt, lh } = codeVariantMetrics(o.variant, o.fontPt, o.style.lineHeight);
  const first = o.start === 0;
  const last = o.end >= o.total;
  const accent = o.variant === 'error' ? '#C0392B' : o.config.accent;
  const ruleStyle = o.variant === 'norun' ? 'dashed' : 'solid';
  const border = p.border
    ? `border:0.6pt solid ${p.border};border-left:${o.variant === 'output' ? `0.6pt solid ${p.border}` : `${CODE_RULE_PT}pt ${ruleStyle} ${accent}`}`
    : `border-left:${CODE_RULE_PT}pt ${ruleStyle} ${accent}`;
  // El borde izquierdo de la salida es fino: se compensa el relleno para que el texto
  // quede alineado con el del código.
  const padLeft = o.variant === 'output' ? `calc(${CODE_PAD_X_MM}mm + ${CODE_RULE_PT - 0.6}pt)` : `${CODE_PAD_X_MM}mm`;
  // Esquinas redondeadas solo en los extremos reales del bloque (no en el corte de página).
  const radius = first && last ? '3pt' : first ? '3pt 3pt 0 0' : last ? '0 0 3pt 3pt' : '0';
  const box = [
    'display:block', 'box-sizing:border-box', 'margin:0',
    `margin-top:${first ? o.style.marginTop : 0}pt`, `margin-bottom:${last ? o.style.marginBottom : 0}pt`,
    `padding:${CODE_PAD_Y_MM}mm ${CODE_PAD_X_MM}mm ${CODE_PAD_Y_MM}mm ${padLeft}`,
    `background:${p.bg}`, `color:${p.fg}`,
    border, `border-radius:${radius}`,
    `font-family:${(o.style.fontFamily || DEFAULT_CODE_FONT_STACK).replace(/"/g, "'")}`,
    `font-size:${pt}pt`, `line-height:${lh}`, 'font-weight:400', 'letter-spacing:0',
    'text-align:left', 'text-transform:none', 'hyphens:none', 'white-space:pre-wrap',
    'overflow-wrap:anywhere', 'word-break:normal', 'tab-size:4',
  ].join(';');
  let inner = '';
  for (let i = o.start; i < o.end; i++) {
    const l = lines[i] ?? '';
    inner += `<div class="cl" style="padding-left:2.2em;text-indent:-2.2em">${l === '' ? '​' : l}</div>`;
  }
  return `<div class="code code--${o.variant}" style="${box}">${inner}</div>`;
}
