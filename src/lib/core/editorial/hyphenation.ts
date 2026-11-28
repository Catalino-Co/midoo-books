/**
 * hyphenation.ts — guionización del español con guiones blandos (U+00AD).
 *
 * Se inserta en el texto ANTES de medir y pintar, así la partición es idéntica en
 * Windows, macOS y Linux (la guionización nativa del navegador depende del sistema y
 * en Electron no está disponible en todas las plataformas). El CSS usa
 * `hyphens: manual`, que solo parte por los guiones blandos insertados aquí.
 *
 * Patrones: paquete `hyphen` (ISC), derivados de hyph-utf8 para español.
 */

import hyphenEs from 'hyphen/es';
import type { DocumentBlock } from '$lib/core/domain/block';
import { mapInlineText } from './inline-markdown';

export const SOFT_HYPHEN = '­';

/** Palabras de menos letras no se parten (evita cortes feos tipo «ca-sa»). */
const MIN_WORD_LENGTH = 6;

/** Bloques de texto corrido que se guionizan (los títulos nunca). */
const HYPHENATED_BLOCK_TYPES = new Set<DocumentBlock['blockType']>(['PARAGRAPH', 'QUOTE', 'CENTERED_PHRASE', 'LIST']);

export function hyphenateSpanish(text: string): string {
  if (!text) return text;
  return hyphenEs.hyphenateSync(text, { minWordLength: MIN_WORD_LENGTH });
}

export function stripSoftHyphens(text: string): string {
  return text.split(SOFT_HYPHEN).join('');
}

/** Guioniza el texto normal de un Markdown en línea (el `código` queda intacto). */
export function hyphenateInline(source: string): string {
  return mapInlineText(source, hyphenateSpanish);
}

/** Línea de lista: «  - [ ] texto» → se guioniza solo «texto». */
const LIST_LINE_PREFIX = /^(\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)/;

/** Devuelve una copia del bloque con el texto guionizado (o el mismo si no aplica). */
export function hyphenateBlock(block: DocumentBlock): DocumentBlock {
  if (!HYPHENATED_BLOCK_TYPES.has(block.blockType) || !block.contentText) return block;
  if (block.blockType === 'LIST') {
    const text = block.contentText
      .split('\n')
      .map((line: string) => {
        const m = line.match(LIST_LINE_PREFIX);
        const prefix = m ? m[1]! : line.match(/^\s*/u)![0];
        return prefix + hyphenateInline(line.slice(prefix.length));
      })
      .join('\n');
    return { ...block, contentText: text };
  }
  return { ...block, contentText: hyphenateInline(block.contentText) };
}

/**
 * Si un fragmento de párrafo termina en guion blando (la página se cortó en mitad de
 * una palabra), el navegador no lo dibujaría al ser fin de párrafo: se cambia por un
 * guion visible.
 */
export function materializeTrailingSoftHyphen(fragment: string): string {
  return fragment.endsWith(SOFT_HYPHEN) ? `${fragment.slice(0, -1)}-` : fragment;
}

/** Igual, para un trozo en Markdown en línea: el guion blando puede ir antes de «**» o «_». */
export function materializeTrailingSoftHyphenInline(fragment: string): string {
  return fragment.replace(/\u00AD((?:\*\*|_)*)$/u, '-$1');
}

/** ¿Se puede partir el texto justo antes del índice `cut`? (tras espacio, guion blando o guion). */
export function isValidBreakAt(text: string, cut: number): boolean {
  if (cut <= 0 || cut >= text.length) return true;
  const prev = text[cut - 1]!;
  const next = text[cut]!;
  return /\s/u.test(prev) || /\s/u.test(next) || prev === SOFT_HYPHEN || prev === '-' || prev === '—' || prev === '–';
}

/**
 * Posiciones de corte válidas alrededor de `cut`, en orden de preferencia.
 *
 * El índice de inicio de línea que da el DOM puede caer un carácter después del guion
 * blando donde el navegador partió la palabra (p. ej. «presentac|ión» en vez de
 * «presenta-|ción»). Cortar ahí deja media palabra sin guion. Se prueban los cortes
 * válidos más cercanos: primero el más próximo (a igual distancia, hacia atrás, que
 * nunca alarga el renglón) y después el otro.
 */
export function breakCutCandidates(text: string, cut: number, lookAhead = 3): number[] {
  if (isValidBreakAt(text, cut)) return [cut];
  let forward: number | null = null;
  for (let j = cut + 1; j <= Math.min(text.length, cut + lookAhead); j++) {
    if (/\s/u.test(text[j - 1]!)) break;
    if (isValidBreakAt(text, j)) { forward = j; break; }
  }
  let backward: number | null = null;
  for (let j = cut - 1; j > 0; j--) {
    if (isValidBreakAt(text, j)) { backward = j; break; }
  }
  const out = [backward, forward].filter((j): j is number => j !== null);
  return out.sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut) || a - b);
}
