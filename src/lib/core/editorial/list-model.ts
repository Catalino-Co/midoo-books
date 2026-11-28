/**
 * list-model.ts — bloque Lista (LIST).
 *
 * El texto del bloque es una lista en Markdown, una línea por elemento:
 *   - viñeta            1. numerada          - [ ] casilla / - [x] marcada
 * La sangría marca el nivel (2 espacios o más por nivel; se respeta cualquier
 * sangría consistente). Una línea sin marca continúa el elemento anterior.
 * El texto de cada elemento admite formato en línea (inline-markdown.ts).
 *
 * Guardarlo como Markdown hace que la lista viaje igual a la exportación Markdown,
 * se pueda pegar desde cualquier editor y no necesite migrar la base de datos.
 */

export type ListItemKind = 'bullet' | 'ordered' | 'task';

export interface ListItem {
  /** 0 = primer nivel. */
  level: number;
  kind: ListItemKind;
  /** Número a mostrar (solo `ordered`), ya contado dentro de su sublista. */
  number?: number;
  /** Delimitador del número: «.» o «)». */
  delimiter?: '.' | ')';
  checked?: boolean;
  /** Markdown en línea del elemento. */
  text: string;
}

const ITEM_LINE = /^(\s*)([-*+]|(\d{1,9})([.)]))(?:\s+|$)(?:\[([ xX])\](?:\s+|$))?(.*)$/;

function indentWidth(ws: string): number {
  let w = 0;
  for (const ch of ws) w += ch === '\t' ? 4 : 1;
  return w;
}

/** ¿Parece una lista en Markdown? (para el importador y el editor). */
export function looksLikeListMarkdown(src: string): boolean {
  const first = src.split('\n').find(l => l.trim() !== '');
  return !!first && ITEM_LINE.test(first);
}

/** Lee la lista. Números consecutivos por sublista, empezando por el primero escrito. */
export function parseListMarkdown(src: string): ListItem[] {
  const items: ListItem[] = [];
  // Pila de sangrías abiertas: índice = nivel.
  const indents: number[] = [];
  // Contadores por nivel (se reinician al abrir una sublista nueva).
  const counters: (number | null)[] = [];

  for (const raw of src.replace(/\r\n/g, '\n').split('\n')) {
    if (raw.trim() === '') continue;
    const m = raw.match(ITEM_LINE);
    if (!m) {
      // Continuación del elemento anterior.
      const last = items[items.length - 1];
      if (last) last.text = last.text ? `${last.text} ${raw.trim()}` : raw.trim();
      else items.push({ level: 0, kind: 'bullet', text: raw.trim() });
      continue;
    }
    const indent = indentWidth(m[1]!);
    while (indents.length > 0 && indent < indents[indents.length - 1]!) {
      indents.pop();
      counters.length = indents.length + 1;
    }
    if (indents.length === 0 || indent > indents[indents.length - 1]!) {
      indents.push(indent);
      counters[indents.length - 1] = null; // sublista nueva
    }
    const level = indents.length - 1;
    // Al volver a un nivel, sus subniveles se cierran.
    counters.length = level + 1;

    const ordered = m[3] !== undefined;
    const task = m[5] !== undefined;
    const item: ListItem = {
      level,
      kind: task ? 'task' : ordered ? 'ordered' : 'bullet',
      text: (m[6] ?? '').trim(),
    };
    if (ordered) {
      const written = Number(m[3]);
      const prev = counters[level];
      item.number = prev == null ? written : prev + 1;
      item.delimiter = m[4] === ')' ? ')' : '.';
      counters[level] = item.number;
    }
    if (task) item.checked = m[5] !== ' ';
    items.push(item);
  }
  return items;
}

/** Lista → Markdown normalizado (2 espacios por nivel). */
export function serializeListMarkdown(items: ListItem[]): string {
  return items
    .map(it => {
      const pad = '  '.repeat(Math.max(0, it.level));
      const marker = it.kind === 'ordered'
        ? `${it.number ?? 1}${it.delimiter ?? '.'}`
        : it.kind === 'task'
          ? `- [${it.checked ? 'x' : ' '}]`
          : '-';
      return `${pad}${marker} ${it.text}`;
    })
    .join('\n');
}

/** Texto visible de la marca (lo que se ve antes del texto). */
export function listMarkerText(item: ListItem): string {
  if (item.kind === 'ordered') return `${item.number ?? 1}${item.delimiter ?? '.'}`;
  if (item.kind === 'task') return item.checked ? '☑' : '☐';
  return item.level % 2 === 0 ? '•' : '◦';
}

// ─── Ayudas para el editor (textarea) ────────────────────────────────────────

export interface TextEdit {
  value: string;
  caret: number;
}

function lineBounds(value: string, caret: number): { start: number; end: number } {
  const start = value.lastIndexOf('\n', caret - 1) + 1;
  const nl = value.indexOf('\n', caret);
  return { start, end: nl === -1 ? value.length : nl };
}

/**
 * Enter dentro de una lista: nueva línea con la misma marca (número + 1, casilla
 * vacía). Si la línea actual está vacía (solo la marca), devuelve null: el editor
 * quita esa marca y sale de la lista.
 */
export function listEnter(value: string, caret: number): TextEdit | null {
  const { start, end } = lineBounds(value, caret);
  const line = value.slice(start, end);
  const m = line.match(ITEM_LINE);
  if (!m) return { value: `${value.slice(0, caret)}\n${value.slice(caret)}`, caret: caret + 1 };
  if ((m[6] ?? '').trim() === '' && caret >= end) return null;
  const ws = m[1]!;
  let marker: string;
  if (m[3] !== undefined) marker = `${Number(m[3]) + 1}${m[4]}`;
  else marker = m[2]!;
  const box = m[5] !== undefined ? ' [ ]' : '';
  const insert = `\n${ws}${marker}${box} `;
  return { value: value.slice(0, caret) + insert + value.slice(caret), caret: caret + insert.length };
}

/** Quita la línea actual (la marca vacía al salir de la lista). */
export function listRemoveCurrentLine(value: string, caret: number): TextEdit {
  const { start, end } = lineBounds(value, caret);
  const before = value.slice(0, Math.max(0, start - 1));
  const after = value.slice(end);
  return { value: before + after, caret: before.length };
}

/** Tab / Mayús+Tab: sube o baja de nivel la línea actual (2 espacios). */
export function listIndent(value: string, caret: number, outdent: boolean): TextEdit {
  const { start } = lineBounds(value, caret);
  if (outdent) {
    const lead = value.slice(start, start + 2).match(/^ {1,2}|^\t/u)?.[0] ?? '';
    if (!lead) return { value, caret };
    return { value: value.slice(0, start) + value.slice(start + lead.length), caret: Math.max(start, caret - lead.length) };
  }
  return { value: `${value.slice(0, start)}  ${value.slice(start)}`, caret: caret + 2 };
}

// ─── Exportación (EPUB/HTML) ─────────────────────────────────────────────────

/**
 * Lista → <ul>/<ol> anidadas válidas en XHTML (una sublista va dentro del <li> padre).
 * `renderText` convierte el Markdown en línea del elemento a HTML ya escapado.
 */
export function listToNestedHtml(items: ListItem[], renderText: (md: string) => string): string {
  const out: string[] = [];
  const stack: { tag: 'ul' | 'ol'; level: number }[] = [];
  const open = (it: ListItem) => {
    const tag = it.kind === 'ordered' ? 'ol' : 'ul';
    const cls = it.kind === 'task' ? ' class="task-list"' : '';
    const start = tag === 'ol' && it.number !== undefined && it.number !== 1 ? ` start="${it.number}"` : '';
    out.push(`<${tag}${cls}${start}>`);
    stack.push({ tag, level: it.level });
  };
  for (const it of items) {
    const tag = it.kind === 'ordered' ? 'ol' : 'ul';
    while (stack.length && stack[stack.length - 1]!.level > it.level) {
      out.push(`</li></${stack.pop()!.tag}>`);
    }
    const top = stack[stack.length - 1];
    if (top && top.level === it.level) {
      out.push('</li>');
      if (top.tag !== tag) {
        out.push(`</${stack.pop()!.tag}>`);
        open(it);
      }
    } else {
      open(it);
    }
    const box = it.kind === 'task' ? `<span class="task-box">${it.checked ? '☑' : '☐'}</span> ` : '';
    out.push(`<li${it.kind === 'task' ? ' class="task"' : ''}>${box}${renderText(it.text)}`);
  }
  while (stack.length) out.push(`</li></${stack.pop()!.tag}>`);
  return out.join('');
}
