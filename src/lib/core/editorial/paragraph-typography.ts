/**
 * paragraph-typography.ts — qué párrafos llevan sangría de primera línea y cuál abre
 * el capítulo con versalitas. Una sola decisión para el motor (PDF y vista previa),
 * el EPUB y el DOCX.
 *
 * Reglas (las de una novela impresa):
 *   - Solo párrafos normales (variante «default»), alineados a la izquierda o justificados,
 *     que no estén anclados al pie.
 *   - Sin sangría el primer párrafo tras un título, separador, imagen, cita, lista…
 *     (salvo «Sangrar también el primer párrafo»).
 *   - Nunca en portadas, créditos, dedicatoria, índice ni Partes.
 *   - La continuación de un párrafo partido entre páginas no se sangra (textBlockCss).
 *   - Con «versalitas al empezar capítulo», el primer párrafo de un capítulo, prólogo,
 *     epílogo o prefacio lleva sus primeras palabras en versalitas y va sin sangría.
 */

import type { DocumentBlock } from '$lib/core/domain/block';
import type { SectionType } from '$lib/core/domain/section';
import type { BookStyleTextAlign } from './book-styles';
import { isBlockAnchoredBottom } from './block-placement';
import type { TypographyConfig } from './typography-config';

export interface ParagraphTreatment {
  /** Sangría de primera línea en mm (0 = sin sangría). */
  indentMm: number;
  /** Palabras iniciales en versalitas (0 = ninguna). */
  leadSmallCaps: number;
}

const NO_INDENT_SECTIONS = new Set<SectionType>([
  'COVER', 'BACK_COVER', 'BLANK', 'TITLE_PAGE', 'CREDITS', 'RIGHTS', 'DEDICATION', 'TOC', 'PART', 'COLOPHON',
]);

const OPENING_SECTIONS = new Set<SectionType>(['CHAPTER', 'PROLOGUE', 'EPILOGUE', 'PREFACE']);

function isBodyParagraph(b: DocumentBlock, alignOf: (b: DocumentBlock) => BookStyleTextAlign): boolean {
  if (b.blockType !== 'PARAGRAPH') return false;
  if ((b.styleVariant ?? 'default') !== 'default') return false;
  if (isBlockAnchoredBottom(b)) return false;
  const a = alignOf(b);
  return a === 'justify' || a === 'left';
}

/**
 * Tratamiento de cada párrafo de una sección (bloques en orden). Solo aparecen en el
 * mapa los párrafos con sangría o versalitas.
 */
export function paragraphTreatments(
  blocks: DocumentBlock[],
  sectionType: SectionType,
  firstLineIndentMm: number,
  config: TypographyConfig,
  alignOf: (b: DocumentBlock) => BookStyleTextAlign,
): Map<string, ParagraphTreatment> {
  const out = new Map<string, ParagraphTreatment>();
  if (NO_INDENT_SECTIONS.has(sectionType)) return out;
  const indent = Math.max(0, firstLineIndentMm || 0);
  const smallCaps = config.chapterOpening === 'small-caps' && OPENING_SECTIONS.has(sectionType);
  let openingDone = false;
  let prevBody = false;
  for (const b of blocks) {
    const body = isBodyParagraph(b, alignOf);
    if (body) {
      if (smallCaps && !openingDone) {
        out.set(b.id, { indentMm: 0, leadSmallCaps: config.smallCapsWords });
      } else if (indent > 0 && (prevBody || config.indentFirstParagraph)) {
        out.set(b.id, { indentMm: indent, leadSmallCaps: 0 });
      }
      openingDone = true;
    }
    prevBody = body;
  }
  return out;
}

/**
 * HTML en línea ya renderizado → las primeras `n` palabras en versalitas. Envuelve cada
 * tramo de texto por separado, así no rompe el anidado de <strong>, <em>, <code>…
 */
export function wrapLeadingWords(html: string, n: number): string {
  if (n <= 0) return html;
  const open = '<span class="lead-sc" style="font-variant:small-caps;letter-spacing:0.04em">';
  let words = 0;
  let inWord = false;
  let done = false;
  return html.replace(/(<[^>]*>)|([^<]+)/g, (_m, tag: string | undefined, text: string | undefined) => {
    if (tag || done || !text) return tag ?? text ?? '';
    let cut = text.length;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      const space = /\s/.test(ch) && !text.startsWith('&nbsp;', i);
      if (!space && !inWord) { inWord = true; words++; }
      if (space && inWord) {
        inWord = false;
        if (words >= n) { cut = i; done = true; break; }
      }
    }
    if (cut === 0) return text;
    return `${open}${text.slice(0, cut)}</span>${text.slice(cut)}`;
  });
}
