import { describe, expect, it } from 'vitest';
import { mergeSectionStructure, parseSectionStructure, sectionContentAtBottom } from './section-structure';
import { isBlockAnchoredBottomInSection, mergeAnchorIntoMetadata } from './block-placement';
import { buildPaginatedLayout } from './page-layout-engine';
import { computeLayoutEngineMetricsForPreviewWidth, CSS_PX_PER_MM } from './document-layout-metrics';
import { DEFAULT_LAYOUT_SETTINGS, type LayoutSettings } from '$lib/core/domain/layout';
import type { DocumentBlock } from '$lib/core/domain/block';
import type { DocumentSection } from '$lib/core/domain/section';

const base = { label: '', subtitle: '', h2StartsPage: false, tocHeadings: true };

describe('sección «Contenido al pie de la página»', () => {
  it('se guarda, se lee y no se pierde cuando otro guardado no lo menciona', () => {
    const on = mergeSectionStructure('{"textTone":"light"}', { ...base, contentAtBottom: true });
    expect(parseSectionStructure(on).contentAtBottom).toBe(true);
    expect(JSON.parse(on!).textTone).toBe('light');
    // Un guardado que no trae el campo (importador, plantillas) lo conserva.
    expect(parseSectionStructure(mergeSectionStructure(on, { ...base, label: 'X' })).contentAtBottom).toBe(true);
    expect(parseSectionStructure(mergeSectionStructure(on, { ...base, contentAtBottom: false })).contentAtBottom).toBe(false);
    expect(sectionContentAtBottom({ settingsJson: null })).toBe(false);
  });

  it('ancla cualquier tipo de bloque de flujo, no los saltos ni las páginas completas', () => {
    const sec = { settingsJson: mergeSectionStructure(null, { ...base, contentAtBottom: true }) };
    expect(isBlockAnchoredBottomInSection({ blockType: 'LIST', metadataJson: null }, sec)).toBe(true);
    expect(isBlockAnchoredBottomInSection({ blockType: 'PARAGRAPH', metadataJson: null }, sec)).toBe(true);
    expect(isBlockAnchoredBottomInSection({ blockType: 'PAGE_BREAK', metadataJson: null }, sec)).toBe(false);
    expect(isBlockAnchoredBottomInSection({ blockType: 'LIST', metadataJson: null }, { settingsJson: null })).toBe(false);
    expect(isBlockAnchoredBottomInSection({ blockType: 'PARAGRAPH', metadataJson: mergeAnchorIntoMetadata(null, 'bottom') }, null)).toBe(true);
  });

  it('página legal: una lista que no se puede anclar ya no crea una segunda página', () => {
    const s = { ...DEFAULT_LAYOUT_SETTINGS, id: 'l', bookId: 'b', pageWidth: 177.8, pageHeight: 254, pageUnit: 'mm', createdAt: '', updatedAt: '' } as LayoutSettings;
    const section = (settingsJson: string | null): DocumentSection => ({
      id: 's', bookId: 'b', sectionType: 'RIGHTS', title: 'Legal', orderIndex: 0, includeInToc: false,
      startOnRightPage: false, settingsJson, createdAt: '', updatedAt: '',
    }) as unknown as DocumentSection;
    let n = 0;
    const blk = (blockType: DocumentBlock['blockType'], contentText: string, anchored: boolean) => ({
      id: `b${n}`, sectionId: 's', blockType, orderIndex: n++, contentText, contentJson: null, styleVariant: 'rights',
      includeInToc: false, keepTogether: false, pageBreakBefore: false, pageBreakAfter: false,
      metadataJson: anchored ? mergeAnchorIntoMetadata(null, 'bottom') : null, createdAt: '', updatedAt: '',
    }) as unknown as DocumentBlock;
    // Párrafos anclados a mano + una lista (sin casilla de anclaje) al final.
    const blocks = [blk('PARAGRAPH', '**Libro**', true), blk('PARAGRAPH', '© 2026 Autora. Todos los derechos reservados.', true), blk('LIST', '- PostgreSQL 16\n- PostgreSQL 17', false)];
    const run = (settingsJson: string | null) => buildPaginatedLayout(
      { bookId: 'b', bookTitle: 'x', layoutSettings: s, sections: [section(settingsJson)], blocksBySectionId: { s: blocks }, assetDimensionsById: {} },
      { engineMetrics: computeLayoutEngineMetricsForPreviewWidth(s, s.pageWidth * CSS_PX_PER_MM) },
    ).pages.filter(p => p.placements.length > 0);

    expect(run(null)).toHaveLength(2); // el problema de antes
    const fixed = run(mergeSectionStructure(null, { ...base, contentAtBottom: true }));
    expect(fixed).toHaveLength(1);
    expect(fixed[0]!.placements.every(pl => pl.anchorBottom)).toBe(true);
  });
});
