import type { DocumentSection } from '$lib/core/domain/section';
import type { DocumentBlock } from '$lib/core/domain/block';
import { sectionLabelParts, parseSectionStructure } from './section-structure';
import { inlinePlainText } from './inline-markdown';
import type { RenderedPage } from './page-layout-model';
import type { TocConfig, TocEntry } from './toc-model';
import { parseTocConfig } from './toc-model';

export const TOC_MARKER = '[[TOC]]';

export function blockContainsTocMarker(text: string): boolean {
  return text.trim() === TOC_MARKER;
}

/**
 * Entradas del índice: Partes, secciones y (según `config.headings`) sus Títulos 2.
 * Sin páginas (primera pasada) las entradas salen sin número: sirven para reservar el
 * alto del índice.
 */
export function buildTocEntries(params: {
  sections: DocumentSection[];
  pages: RenderedPage[];
  blocksBySectionId?: Record<string, DocumentBlock[]>;
  config?: TocConfig;
}): TocEntry[] {
  const { sections, pages } = params;
  const config = params.config ?? parseTocConfig(null);
  const sortedSections = [...sections].sort((a, b) => a.orderIndex - b.orderIndex);

  // Página de cada bloque (primer trozo) y de cada sección.
  const pageOfBlock = new Map<string, string | null>();
  const pageOfSection = new Map<string, string | null>();
  for (const page of pages) {
    if (page.primarySectionId && !pageOfSection.has(page.primarySectionId)) {
      pageOfSection.set(page.primarySectionId, page.editorialPageLabel ?? null);
    }
    for (const pl of page.placements) {
      const id = pl.block?.id;
      if (id && !pageOfBlock.has(id)) pageOfBlock.set(id, page.editorialPageLabel ?? null);
    }
  }

  const out: TocEntry[] = [];
  let index = 0;
  for (const section of sortedSections) {
    if (!section.includeInToc || section.title.trim() === '') continue;
    const { label, name } = sectionLabelParts(section);
    const isPart = section.sectionType === 'PART';
    out.push({
      label: section.title.trim(),
      targetSectionId: section.id,
      targetSectionType: section.sectionType,
      pageNumberVisible: pageOfSection.get(section.id) ?? null,
      orderIndex: index++,
      level: isPart ? 0 : 1,
      sourceType: 'section',
      kind: isPart ? 'part' : 'section',
      numberLabel: label,
      name,
    });
    if (isPart || config.headings === 'none' || !parseSectionStructure(section.settingsJson).tocHeadings) continue;
    const blocks = [...(params.blocksBySectionId?.[section.id] ?? [])].sort((a, b) => a.orderIndex - b.orderIndex);
    for (const b of blocks) {
      if (b.blockType !== 'HEADING_2' || !b.contentText.trim()) continue;
      if (config.headings === 'marked' && !b.includeInToc) continue;
      const text = inlinePlainText(b.contentText.trim()).replace(/\u00AD/g, '');
      out.push({
        label: text,
        targetSectionId: section.id,
        targetSectionType: section.sectionType,
        pageNumberVisible: pageOfBlock.get(b.id) ?? null,
        orderIndex: index++,
        level: 2,
        sourceType: 'block',
        kind: 'heading',
        numberLabel: null,
        name: text,
        targetBlockId: b.id,
      });
    }
  }
  return out;
}

export function resolveTocConfig(rawJson: string | null | undefined): TocConfig {
  return parseTocConfig(rawJson);
}
