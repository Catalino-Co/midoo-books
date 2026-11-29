/**
 * figure-numbering.ts — «Figura 9.1 — pie» numerado solo en orden de lectura.
 *
 * Igual que «Día {n}» en las etiquetas: se aplica a una copia de los bloques antes de
 * medir (el motor mide el pie ya numerado) y también en EPUB/DOCX. El texto guardado
 * en el bloque no cambia.
 *   - book:    Figura 1, 2, 3… en todo el libro.
 *   - chapter: Figura 9.1, 9.2… El número del capítulo sale del título de la sección
 *              («Capítulo 9 — …», «Anexo B — …»); si no lo trae, se cuentan los capítulos.
 */

import type { DocumentBlock } from '$lib/core/domain/block';
import type { DocumentSection } from '$lib/core/domain/section';
import type { ComponentsConfig } from './components-config';
import { parseImageBlockContent, serializeImageBlockContent } from './image-block-content';

/** «Capítulo 9 — …» → «9»; «Anexo B — …» → «B». */
export function sectionNumberFromTitle(title: string): string | null {
  const m = title.match(/^\s*(?:cap[ií]tulo|chapter|anexo|ap[eé]ndice|appendix|parte|part)\s+([0-9]+|[A-Z]|[IVXLC]+)\b/i);
  return m ? m[1]!.toUpperCase() : null;
}

export function applyFigureNumbering(
  sections: DocumentSection[],
  blocksBySectionId: Record<string, DocumentBlock[]>,
  config: ComponentsConfig,
): Record<string, DocumentBlock[]> {
  const mode = config.figures.numbering;
  if (mode === 'none') return blocksBySectionId;
  const label = config.figures.label;
  const out: Record<string, DocumentBlock[]> = { ...blocksBySectionId };
  let inBook = 0;
  let chapterOrdinal = 0;
  for (const s of [...sections].sort((a, b) => a.orderIndex - b.orderIndex)) {
    if (s.sectionType === 'CHAPTER') chapterOrdinal++;
    const prefix = sectionNumberFromTitle(s.title) ?? (s.sectionType === 'CHAPTER' ? String(chapterOrdinal) : null);
    let inSection = 0;
    const list = blocksBySectionId[s.id];
    if (!list) continue;
    out[s.id] = [...list].sort((a, b) => a.orderIndex - b.orderIndex).map(b => {
      if (b.blockType !== 'IMAGE') return b;
      const img = parseImageBlockContent(b.contentJson);
      if (img.fillPage || !img.assetId || s.sectionType === 'COVER' || s.sectionType === 'BACK_COVER') return b;
      inBook++;
      inSection++;
      const num = mode === 'chapter' && prefix ? `${prefix}.${inSection}` : String(inBook);
      const caption = img.caption.trim() ? `${label} ${num} — ${img.caption.trim()}` : `${label} ${num}`;
      return { ...b, contentJson: serializeImageBlockContent({ ...img, caption }) };
    });
  }
  return out;
}
