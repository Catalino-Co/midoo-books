/**
 * markdown-to-blocks.ts
 *
 * Importación de Markdown por sección: convierte el texto en borradores de bloques.
 * Usa el lexer de `marked` (listas, código, tablas y citas bien delimitados) y
 * conserva el formato en línea tal cual (inline-markdown.ts lo interpreta al pintar).
 */

import { marked, type Tokens } from 'marked';
import type { BlockType } from '$lib/core/domain/block';
import { serializeListMarkdown, type ListItem } from './list-model';
import { codeContentFromFenceInfo, serializeCodeContent } from './code-content';

/** Borrador listo para CreateBlockInput (sin sectionId). */
export interface MarkdownBlockDraft {
  blockType: BlockType;
  contentText: string;
  contentJson?: string | null;
}

export interface MarkdownImportPreview {
  blockCount: number;
  byType: Partial<Record<BlockType, number>>;
  samples: { type: BlockType; excerpt: string }[];
}

const MAX_SAMPLES = 18;

function truncate(s: string, max: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return t.slice(0, max) + '…';
}

function excerptForDraft(d: MarkdownBlockDraft): string {
  if (d.blockType === 'SEPARATOR') return '— separador —';
  if (d.blockType === 'PAGE_BREAK') return '— salto de página —';
  if (!d.contentText.trim()) return '—';
  return truncate(d.contentText, 72);
}

/**
 * Valida texto antes de parsear (UI / servicio).
 */
export function validateMarkdownForImport(source: string): { ok: true } | { ok: false; message: string } {
  if (source.trim().length === 0) {
    return { ok: false, message: 'El Markdown está vacío. Pega o carga contenido antes de importar.' };
  }
  return { ok: true };
}

/**
 * Construye resumen para la vista previa de importación.
 */
export function buildMarkdownImportPreview(drafts: MarkdownBlockDraft[]): MarkdownImportPreview {
  const byType: Partial<Record<BlockType, number>> = {};
  for (const d of drafts) {
    byType[d.blockType] = (byType[d.blockType] ?? 0) + 1;
  }
  const samples = drafts.slice(0, MAX_SAMPLES).map(d => ({
    type: d.blockType,
    excerpt: excerptForDraft(d),
  }));
  return { blockCount: drafts.length, byType, samples };
}

/** Etiquetas visibles de las cajas `::: tipo` (hasta que exista el bloque Caja, fase 3). */
const CALLOUT_LABELS: Record<string, string> = {
  nota: 'NOTA',
  importante: 'IMPORTANTE',
  cuidado: 'CUIDADO',
  desdecero: 'SI EMPIEZAS DESDE CERO',
  regla: 'REGLA',
  produccion: 'EN LA PLANTA',
  ia: 'IA: ÚSALA CON CRITERIO',
  resumen: 'EN RESUMEN',
  proposito: 'EN ESTE CAPÍTULO',
};

/** Quita atributos de pandoc al final de un título: «Título {.unnumbered #id}». */
export function stripPandocAttributes(text: string): string {
  return text.replace(/\s*\{[^{}]*\}\s*$/u, '').trim();
}

type MdToken = Tokens.Generic;

function listTokenToItems(list: Tokens.List, level: number, out: ListItem[]): void {
  let n = typeof list.start === 'number' ? list.start : 1;
  for (const item of list.items) {
    const textParts: string[] = [];
    const nested: Tokens.List[] = [];
    for (const t of item.tokens as MdToken[]) {
      if (t.type === 'list') nested.push(t as Tokens.List);
      else if (t.type === 'text' || t.type === 'paragraph') textParts.push(String((t as Tokens.Text).text ?? '').trim());
      else if (t.type === 'code') textParts.push(`\`${String((t as Tokens.Code).text).replace(/\n/g, ' ')}\``);
      else if (t.type !== 'space' && t.type !== 'checkbox' && t.raw?.trim()) textParts.push(t.raw.trim());
    }
    const it: ListItem = {
      level,
      kind: item.task ? 'task' : list.ordered ? 'ordered' : 'bullet',
      text: textParts.filter(Boolean).join(' ').replace(/\s*\n\s*/g, ' '),
    };
    if (list.ordered && !item.task) { it.number = n++; it.delimiter = '.'; }
    if (item.task) it.checked = !!item.checked;
    out.push(it);
    for (const sub of nested) listTokenToItems(sub, level + 1, out);
  }
}

function tokensToDrafts(tokens: MdToken[], out: MarkdownBlockDraft[]): void {
  for (const t of tokens) {
    switch (t.type) {
      case 'heading': {
        const depth = (t as Tokens.Heading).depth;
        const blockType: BlockType = depth <= 1 ? 'HEADING_1' : depth === 2 ? 'HEADING_2' : depth === 3 ? 'HEADING_3' : 'HEADING_4';
        out.push({ blockType, contentText: stripPandocAttributes((t as Tokens.Heading).text) });
        break;
      }
      case 'paragraph': {
        const text = String((t as Tokens.Paragraph).text).trim();
        if (!text) break;
        if (text === '[[PAGE_BREAK]]') { out.push({ blockType: 'PAGE_BREAK', contentText: '' }); break; }
        const img = text.match(/^!\[([^\]]*)\]\(([^)]+)\)$/);
        if (img) {
          const alt = img[1]!.trim();
          const src = img[2]!.trim();
          const note = [alt && `Alt: ${alt}`, src && `Origen: ${src}`].filter(Boolean).join(' · ');
          out.push({ blockType: 'IMAGE', contentText: note || src });
          break;
        }
        const center = text.match(/^<center>([\s\S]*)<\/center>$/i);
        if (center) { out.push({ blockType: 'CENTERED_PHRASE', contentText: center[1]!.trim() }); break; }
        out.push({ blockType: 'PARAGRAPH', contentText: text });
        break;
      }
      case 'list': {
        const items: ListItem[] = [];
        listTokenToItems(t as Tokens.List, 0, items);
        if (items.length) out.push({ blockType: 'LIST', contentText: serializeListMarkdown(items) });
        break;
      }
      case 'code': {
        // Lenguaje y variante desde la «info» del bloque: ```sql · ```{.sql .norun} · ```text
        const raw = String(t.raw ?? '');
        const info = raw.match(/^\s{0,3}(?:`{3,}|~{3,})([^\n]*)/)?.[1] ?? String((t as Tokens.Code).lang ?? '');
        out.push({
          blockType: 'CODE',
          contentText: String((t as Tokens.Code).text),
          contentJson: serializeCodeContent(codeContentFromFenceInfo(info)),
        });
        break;
      }
      case 'blockquote': {
        const text = String((t as Tokens.Blockquote).text ?? '').trim();
        if (text) out.push({ blockType: 'QUOTE', contentText: text });
        break;
      }
      case 'table': {
        // Hasta que exista el bloque Tabla (fase 3): una línea por fila.
        const tb = t as Tokens.Table;
        const row = (cells: Tokens.TableCell[]) => cells.map(c => c.text.trim()).join('  |  ');
        out.push({ blockType: 'PARAGRAPH', contentText: row(tb.header) });
        for (const r of tb.rows) out.push({ blockType: 'PARAGRAPH', contentText: row(r) });
        break;
      }
      case 'hr':
        out.push({ blockType: 'SEPARATOR', contentText: '' });
        break;
      case 'html': {
        const raw = String(t.raw ?? '').trim();
        if (/^<!--\s*(pagebreak|page-break|PAGE_BREAK)\s*-->$/i.test(raw)) out.push({ blockType: 'PAGE_BREAK', contentText: '' });
        const center = raw.match(/^<center>([\s\S]*)<\/center>$/i);
        if (center) out.push({ blockType: 'CENTERED_PHRASE', contentText: center[1]!.trim() });
        // Otros comentarios (<!-- test:… -->, <!-- DIAGRAMA: … -->) se ignoran aquí.
        break;
      }
      case 'space':
      case 'def':
        break;
      default: {
        const text = String((t as Tokens.Text).text ?? t.raw ?? '').trim();
        if (text) out.push({ blockType: 'PARAGRAPH', contentText: text });
      }
    }
  }
}

/** Trozos del documento: Markdown normal o cajas `::: tipo … :::` (fuera de bloques de código). */
function splitFencedDivs(source: string): { kind: string | null; body: string }[] {
  const out: { kind: string | null; body: string }[] = [];
  let buf: string[] = [];
  let kind: string | null = null;
  let fence: string | null = null;
  const flush = () => {
    if (buf.length) out.push({ kind, body: buf.join('\n') });
    buf = [];
  };
  for (const line of source.split('\n')) {
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1]![0]!.repeat(3);
      else if (line.trim().startsWith(fence)) fence = null;
      buf.push(line);
      continue;
    }
    if (!fence) {
      const open = line.match(/^:{3,}\s*\{?\s*\.?([\w-]+)[^}]*\}?\s*$/);
      if (open && kind === null) { flush(); kind = open[1]!.toLowerCase(); continue; }
      if (/^:{3,}\s*$/.test(line) && kind !== null) { flush(); kind = null; continue; }
    }
    buf.push(line);
  }
  flush();
  return out;
}

/**
 * Convierte Markdown en borradores de bloques (lexer de `marked`).
 *   - # / ## / ### / #### → Título 1–4 (sin atributos de pandoc `{…}`).
 *   - Párrafos con su formato en línea (negrita, cursiva, código, enlaces).
 *   - Listas (viñetas, numeradas, casillas, anidadas) → bloque Lista.
 *   - > cita → Cita · --- → Separador · [[PAGE_BREAK]] / <!-- pagebreak --> → Salto.
 *   - ```código``` → Código (lenguaje y variante: ```sql, ```{.sql .norun}, ```{.sql .error}, ```text = salida).
 *   - Tablas → una línea por fila (hasta la fase 3).
 *   - ::: tipo … ::: → etiqueta («NOTA», «CUIDADO»…) + su contenido; ::: nivel → Etiqueta en píldora.
 * No crea secciones: todo el contenido pertenece a la sección actual.
 */
export function parseMarkdownToBlockDrafts(source: string): MarkdownBlockDraft[] {
  const normalized = source.replace(/\r\n/g, '\n')
    .replace(/<!--\s*test:[^>]*-->\s*\n?/g, '');
  const out: MarkdownBlockDraft[] = [];
  for (const chunk of splitFencedDivs(normalized)) {
    const drafts: MarkdownBlockDraft[] = [];
    tokensToDrafts(marked.lexer(chunk.body) as MdToken[], drafts);
    if (chunk.kind === null) { out.push(...drafts); continue; }
    if (chunk.kind === 'nivel') {
      const text = drafts.map(d => d.contentText).filter(Boolean).join(' ');
      if (text) out.push({ blockType: 'BADGE', contentText: text, contentJson: JSON.stringify({ shape: 'pill' }) });
      continue;
    }
    out.push({ blockType: 'HEADING_4', contentText: CALLOUT_LABELS[chunk.kind] ?? chunk.kind.toUpperCase() });
    out.push(...drafts);
  }
  return out;
}
