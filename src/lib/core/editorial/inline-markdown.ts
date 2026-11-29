/**
 * inline-markdown.ts — formato dentro del texto (negrita, cursiva, código, enlaces).
 *
 * El texto de los bloques se guarda como Markdown en línea (subconjunto):
 *   **negrita**  ·  *cursiva* o _cursiva_  ·  `código`  ·  [texto](https://…)
 *   y escapes con barra invertida: \*  \_  \`  \[  \]  \\
 *
 * Una sola representación (segmentos con marcas) sirve para todo:
 *   - renderInlineHtml(): lo que pintan BookPage y el medidor (mismo HTML → misma altura);
 *   - inlinePlainText():  el texto visible (cortes de página, conteos, títulos);
 *   - sliceInline():      un trozo del texto visible otra vez en Markdown equilibrado
 *                         (un párrafo que se parte entre páginas no deja ** abiertos);
 *   - hyphenateInline():  guiones blandos solo en el texto normal, nunca en el código.
 *
 * Reglas de énfasis simplificadas de CommonMark: un delimitador abre si le sigue un
 * carácter no blanco y cierra si le precede uno no blanco; «_» no abre ni cierra entre
 * letras o números (así `p_orden_id` escrito sin comillas no se vuelve cursiva).
 * Lo que no cierra se queda como texto literal.
 */

export interface InlineSegment {
  text: string;
  strong?: boolean;
  em?: boolean;
  code?: boolean;
  href?: string;
}

// ─── Análisis ────────────────────────────────────────────────────────────────

type Node =
  | { t: 'text'; text: string }
  | { t: 'code'; text: string }
  | { t: 'link'; href: string; children: Node[] }
  | { t: 'delim'; ch: '*' | '_'; count: number; canOpen: boolean; canClose: boolean }
  | { t: 'em' | 'strong'; children: Node[] };

const ESCAPABLE = new Set(['\\', '`', '*', '_', '[', ']', '(', ')', '#', '+', '-', '.', '!', '{', '}', '<', '>', '|', '~']);
const QUICK_CHECK = /[*_`[\\]/;

const isSpace = (c: string | undefined) => c === undefined || /\s/u.test(c);
const isAlnum = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
const isPunct = (c: string | undefined) => c !== undefined && /[\p{P}\p{S}]/u.test(c);

/** ¿El texto trae alguna marca? (atajo: la mayoría de los párrafos no tiene ninguna). */
export function hasInlineMarkup(src: string): boolean {
  return QUICK_CHECK.test(src);
}

function tokenize(src: string): Node[] {
  const out: Node[] = [];
  let buf = '';
  const flush = () => { if (buf) { out.push({ t: 'text', text: buf }); buf = ''; } };
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (c === '\\' && i + 1 < src.length && ESCAPABLE.has(src[i + 1]!)) {
      buf += src[i + 1];
      i += 2;
      continue;
    }
    if (c === '`') {
      let n = 1;
      while (src[i + n] === '`') n++;
      const fence = '`'.repeat(n);
      let j = i + n;
      let close = -1;
      while (j < src.length) {
        const k = src.indexOf(fence, j);
        if (k === -1) break;
        // El cierre debe tener exactamente n comillas.
        if (src[k + n] === '`') { j = k + n; while (src[j] === '`') j++; continue; }
        close = k;
        break;
      }
      if (close === -1) { buf += fence; i += n; continue; }
      let content = src.slice(i + n, close);
      // CommonMark: un espacio a cada lado se quita si ambos existen y no es todo espacios.
      if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && content.trim()) {
        content = content.slice(1, -1);
      }
      flush();
      out.push({ t: 'code', text: content });
      i = close + n;
      continue;
    }
    if (c === '[') {
      const link = matchLink(src, i);
      if (link) {
        flush();
        out.push({ t: 'link', href: link.href, children: parseNodes(link.label) });
        i = link.end;
        continue;
      }
      buf += c;
      i++;
      continue;
    }
    if (c === '*' || c === '_') {
      let n = 1;
      while (src[i + n] === c) n++;
      const before = i > 0 ? src[i - 1] : undefined;
      const after = src[i + n];
      // Flanqueo simplificado (CommonMark §6.2).
      const leftFlanking = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const rightFlanking = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      let canOpen = leftFlanking;
      let canClose = rightFlanking;
      if (c === '_') {
        canOpen = leftFlanking && (!rightFlanking || isPunct(before)) && !isAlnum(before);
        canClose = rightFlanking && (!leftFlanking || isPunct(after)) && !isAlnum(after);
      }
      flush();
      out.push({ t: 'delim', ch: c, count: n, canOpen, canClose });
      i += n;
      continue;
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

/** [texto](destino) con corchetes equilibrados; el destino no lleva espacios. */
function matchLink(src: string, start: number): { label: string; href: string; end: number } | null {
  let depth = 0;
  let i = start;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '\\') { i++; continue; }
    if (c === '[') depth++;
    else if (c === ']') { depth--; if (depth === 0) break; }
  }
  if (depth !== 0 || src[i + 1] !== '(') return null;
  const close = src.indexOf(')', i + 2);
  if (close === -1) return null;
  const href = src.slice(i + 2, close).trim();
  if (!href || /\s/u.test(href)) return null;
  return { label: src.slice(start + 1, i), href, end: close + 1 };
}

/** Empareja delimitadores (algoritmo de pila simplificado) y arma el árbol. */
function resolveEmphasis(nodes: Node[]): Node[] {
  const list = [...nodes];
  for (let ci = 0; ci < list.length; ci++) {
    const closer = list[ci]!;
    if (closer.t !== 'delim' || !closer.canClose || closer.count === 0) continue;
    for (let oi = ci - 1; oi >= 0; oi--) {
      const opener = list[oi]!;
      if (opener.t !== 'delim' || opener.ch !== closer.ch || !opener.canOpen || opener.count === 0) continue;
      // Regla del múltiplo de 3 (CommonMark) para *** ambiguos.
      if ((opener.canClose || closer.canOpen)
        && (opener.count + closer.count) % 3 === 0
        && !(opener.count % 3 === 0 && closer.count % 3 === 0)) continue;
      const use = opener.count >= 2 && closer.count >= 2 ? 2 : 1;
      const inner = list.slice(oi + 1, ci);
      const wrapped: Node = { t: use === 2 ? 'strong' : 'em', children: resolveEmphasis(inner) };
      opener.count -= use;
      closer.count -= use;
      list.splice(oi + 1, ci - oi - 1, wrapped);
      ci = oi + 1;
      if (closer.count > 0) { ci--; } // el mismo cierre puede cerrar otro nivel
      break;
    }
  }
  // Delimitadores sobrantes → texto literal.
  return list
    .map(n => (n.t === 'delim' ? (n.count > 0 ? { t: 'text', text: n.ch.repeat(n.count) } as Node : null) : n))
    .filter((n): n is Node => n !== null);
}

function parseNodes(src: string): Node[] {
  return resolveEmphasis(tokenize(src));
}

function flatten(nodes: Node[], marks: Omit<InlineSegment, 'text'>, out: InlineSegment[]): void {
  for (const n of nodes) {
    switch (n.t) {
      case 'text': push(out, { ...marks, text: n.text }); break;
      case 'code': push(out, { ...marks, code: true, text: n.text }); break;
      case 'link': flatten(n.children, { ...marks, href: n.href }, out); break;
      case 'em': flatten(n.children, { ...marks, em: true }, out); break;
      case 'strong': flatten(n.children, { ...marks, strong: true }, out); break;
      default: break;
    }
  }
}

function sameMarks(a: InlineSegment, b: InlineSegment): boolean {
  return !!a.strong === !!b.strong && !!a.em === !!b.em && !!a.code === !!b.code && (a.href ?? '') === (b.href ?? '');
}

function push(out: InlineSegment[], seg: InlineSegment): void {
  if (!seg.text) return;
  const last = out[out.length - 1];
  if (last && sameMarks(last, seg)) last.text += seg.text;
  else out.push(clean(seg));
}

function clean(seg: InlineSegment): InlineSegment {
  const s: InlineSegment = { text: seg.text };
  if (seg.strong) s.strong = true;
  if (seg.em) s.em = true;
  if (seg.code) s.code = true;
  if (seg.href) s.href = seg.href;
  return s;
}

const parseCache = new Map<string, InlineSegment[]>();
const PARSE_CACHE_MAX = 20_000;

/** Segmentos con marcas (resultado en caché: no modificar). */
export function parseInline(src: string): InlineSegment[] {
  if (!src) return [];
  if (!hasInlineMarkup(src)) return [{ text: src }];
  const hit = parseCache.get(src);
  if (hit) return hit;
  const out: InlineSegment[] = [];
  flatten(parseNodes(src), {}, out);
  if (parseCache.size >= PARSE_CACHE_MAX) parseCache.clear();
  parseCache.set(src, out);
  return out;
}

/** Texto visible, sin marcas. */
export function inlinePlainText(src: string): string {
  if (!hasInlineMarkup(src)) return src;
  return parseInline(src).map(s => s.text).join('');
}

// ─── HTML ────────────────────────────────────────────────────────────────────

/** Estilo del código en línea. La familia sale del rol «Código» cuando exista (fase 2). */
export const INLINE_CODE_CSS = [
  // Comillas simples: va dentro de style="…".
  "font-family:'JetBrains Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace",
  'font-size:0.86em',
  'background:rgba(20,33,47,0.07)',
  'padding:0 0.22em',
  'border-radius:2px',
  'hyphens:none',
  'white-space:pre-wrap',
].join(';');

const LINK_CSS = 'color:inherit;text-decoration:underline;text-decoration-thickness:0.06em;text-underline-offset:0.12em';

function escHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function escAttr(s: string): string {
  return escHtml(s).replace(/"/g, '&quot;');
}

/** Solo enlaces web, de correo o anclas internas (nada de javascript:). */
export function safeHref(href: string): string | null {
  const h = href.trim();
  if (/^(https?:|mailto:)/i.test(h) || h.startsWith('#')) return h;
  return null;
}

export interface RenderInlineOptions {
  /** CSS del código en línea (por defecto INLINE_CODE_CSS). */
  codeCss?: string;
  /** Sin estilos en línea (EPUB: el CSS va en la hoja de estilos). */
  bare?: boolean;
}

/** HTML escapado con <strong>, <em>, <code> y <a>. Mismo HTML para medir y pintar. */
/**
 * Raya de diálogo e inciso pegada a su palabra: «—dijo», «Tomás—.» no se separan al
 * final de renglón (Chromium permite cortar antes y después de «—»). Cada palabra con
 * raya va en un <span> sin corte; el texto visible no cambia.
 */
function keepDashesWithWords(escaped: string, bare: boolean): string {
  if (!escaped.includes('—')) return escaped;
  const open = bare ? '<span class="nw">' : '<span style="white-space:nowrap">';
  return escaped.replace(/[^\s]+/g, tok => (tok.length > 1 && tok.includes('—') ? `${open}${tok}</span>` : tok));
}

export function renderInlineHtml(src: string, opts: RenderInlineOptions = {}): string {
  if (!src) return '';
  if (!hasInlineMarkup(src)) return keepDashesWithWords(escHtml(src), !!opts.bare);
  const codeCss = opts.bare ? '' : ` style="${opts.codeCss ?? INLINE_CODE_CSS}"`;
  const linkCss = opts.bare ? '' : ` style="${LINK_CSS}"`;
  let html = '';
  for (const seg of parseInline(src)) {
    let h = seg.code ? escHtml(seg.text) : keepDashesWithWords(escHtml(seg.text), !!opts.bare);
    if (seg.code) h = `<code${codeCss}>${h}</code>`;
    if (seg.em) h = `<em>${h}</em>`;
    if (seg.strong) h = `<strong>${h}</strong>`;
    if (seg.href) {
      const href = safeHref(seg.href);
      if (href) h = `<a href="${escAttr(href)}"${linkCss}>${h}</a>`;
    }
    html += h;
  }
  return html;
}

// ─── Vuelta a Markdown ───────────────────────────────────────────────────────

function escMd(s: string): string {
  return s.replace(/[\\`*_[\]]/g, m => `\\${m}`);
}

function codeSpan(text: string): string {
  let n = 1;
  for (const run of text.match(/`+/g) ?? []) n = Math.max(n, run.length + 1);
  const fence = '`'.repeat(n);
  const pad = text.startsWith('`') || text.endsWith('`') || (text.startsWith(' ') && text.endsWith(' ') && text.trim()) ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

/** Segmentos → Markdown en línea equilibrado. */
export function segmentsToMarkdown(segs: InlineSegment[]): string {
  let out = '';
  for (const seg of segs) {
    let s = seg.code ? codeSpan(seg.text) : escMd(seg.text);
    if (!seg.code && (seg.em || seg.strong)) {
      // Los espacios de los bordes quedan fuera de los delimitadores (si no, no cierran).
      const lead = s.match(/^\s*/u)![0];
      const trail = s.slice(lead.length).match(/\s*$/u)![0];
      const core = s.slice(lead.length, s.length - trail.length);
      if (core) {
        let w = core;
        if (seg.em) w = `_${w}_`;
        if (seg.strong) w = `**${w}**`;
        s = lead + w + trail;
      }
    } else if (seg.code) {
      if (seg.em) s = `_${s}_`;
      if (seg.strong) s = `**${s}**`;
    }
    if (seg.href) s = `[${s}](${seg.href})`;
    out += s;
  }
  return out;
}

/**
 * Trozo [start, end) del texto VISIBLE, devuelto como Markdown equilibrado.
 * Sin marcas en el texto, equivale a src.slice(start, end).
 */
export function sliceInline(src: string, start: number, end: number = Number.POSITIVE_INFINITY): string {
  if (!hasInlineMarkup(src)) return src.slice(start, end);
  const segs = parseInline(src);
  const out: InlineSegment[] = [];
  let pos = 0;
  for (const seg of segs) {
    const a = pos;
    const b = pos + seg.text.length;
    pos = b;
    const from = Math.max(a, start);
    const to = Math.min(b, end);
    if (from < to) out.push({ ...seg, text: seg.text.slice(from - a, to - a) });
  }
  return segmentsToMarkdown(out);
}

// ─── Guionización ────────────────────────────────────────────────────────────

/** Aplica `fn` (p. ej. guionizar) solo al texto normal: el código queda intacto. */
export function mapInlineText(src: string, fn: (text: string) => string): string {
  if (!hasInlineMarkup(src)) return fn(src);
  const segs = parseInline(src).map(s => (s.code || s.href ? s : { ...s, text: fn(s.text) }));
  return segmentsToMarkdown(segs);
}
