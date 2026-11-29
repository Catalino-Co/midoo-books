/**
 * block-placement.ts — dónde se coloca un bloque dentro de la página.
 *
 * «Anclar al pie de la página»: el bloque se dibuja pegado al final de la caja de
 * texto (p. ej. la referencia bíblica al pie de cada día de un devocional, o el lema
 * de una portada). Lo que venga después empieza en la página siguiente.
 *
 * Se guarda en `DocumentBlock.metadataJson` bajo la clave `placement`, sin tocar
 * la clave `layout` (alineación, ancho, énfasis).
 */

import type { BlockType, DocumentBlock } from '$lib/core/domain/block';
import type { DocumentSection } from '$lib/core/domain/section';
import { sectionContentAtBottom } from './section-structure';

export type BlockAnchor = 'flow' | 'bottom';

const PLACEMENT_KEY = 'placement';

function parseRoot(metadataJson: string | null | undefined): Record<string, unknown> {
  if (!metadataJson?.trim()) return {};
  try {
    const p = JSON.parse(metadataJson) as unknown;
    return p && typeof p === 'object' && !Array.isArray(p) ? { ...(p as Record<string, unknown>) } : {};
  } catch {
    return {};
  }
}

/** Tipos que se pueden anclar: bloques que no se parten y no ocupan la página entera. */
export function blockSupportsAnchor(type: BlockType): boolean {
  switch (type) {
    case 'HEADING_1': case 'HEADING_2': case 'HEADING_3': case 'HEADING_4':
    case 'HEADING_5': case 'HEADING_6':
    case 'QUOTE': case 'CENTERED_PHRASE': case 'PARAGRAPH':
    case 'IMAGE': case 'SEPARATOR': case 'BADGE': case 'VERSE':
      return true;
    default:
      return false;
  }
}

export function parseBlockAnchor(metadataJson: string | null | undefined): BlockAnchor {
  const placement = parseRoot(metadataJson)[PLACEMENT_KEY];
  if (placement && typeof placement === 'object' && !Array.isArray(placement)) {
    return (placement as Record<string, unknown>).anchor === 'bottom' ? 'bottom' : 'flow';
  }
  return 'flow';
}

/** ¿El bloque va anclado al pie? (solo tipos que lo admiten). */
export function isBlockAnchoredBottom(block: Pick<DocumentBlock, 'blockType' | 'metadataJson'>): boolean {
  return blockSupportsAnchor(block.blockType) && parseBlockAnchor(block.metadataJson) === 'bottom';
}

/** Guarda el anclaje preservando el resto de claves del metadata. */
export function mergeAnchorIntoMetadata(metadataJson: string | null | undefined, anchor: BlockAnchor): string | null {
  const root = parseRoot(metadataJson);
  if (anchor === 'bottom') root[PLACEMENT_KEY] = { anchor: 'bottom' };
  else delete root[PLACEMENT_KEY];
  return Object.keys(root).length ? JSON.stringify(root) : null;
}

/**
 * Tipos que ancla la opción de sección «Contenido al pie de la página»: todo lo que va
 * en el flujo (también listas, código, tablas y cajas, que se colocan enteros), salvo
 * lo que ocupa su propia página o es un salto.
 */
function sectionAnchorApplies(type: BlockType): boolean {
  return type !== 'PAGE_BREAK' && type !== 'CHAPTER_OPENING' && type !== 'TITLE_PAGE';
}

/**
 * ¿El bloque va anclado al pie? Por su propia opción o porque su sección ancla todo
 * el contenido (section-structure.ts → contentAtBottom). Lo usa el motor.
 */
export function isBlockAnchoredBottomInSection(
  block: Pick<DocumentBlock, 'blockType' | 'metadataJson'>,
  section: Pick<DocumentSection, 'settingsJson'> | null | undefined,
): boolean {
  if (sectionContentAtBottom(section) && sectionAnchorApplies(block.blockType)) return true;
  return isBlockAnchoredBottom(block);
}
