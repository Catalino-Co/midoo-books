import { describe, expect, it } from 'vitest';
import { buildPaginatedLayout } from './page-layout-engine';
import { computeLayoutEngineMetricsForPreviewWidth, CSS_PX_PER_MM, getEngineContentBoxMm } from './document-layout-metrics';
import { DEFAULT_LAYOUT_SETTINGS, type LayoutSettings } from '$lib/core/domain/layout';
import type { DocumentBlock } from '$lib/core/domain/block';
import type { DocumentSection } from '$lib/core/domain/section';
import type { BookLayoutSnapshot } from './page-layout-model';

/** Formato de los PDF de referencia del autor: 384 × 600 pt = 135,5 × 211,7 mm. */
function settings(overrides: Partial<LayoutSettings> = {}): LayoutSettings {
  return {
    ...DEFAULT_LAYOUT_SETTINGS,
    id: 'ls-1' as LayoutSettings['id'],
    bookId: 'book-1',
    pageWidth: 135.5,
    pageHeight: 211.7,
    pageUnit: 'mm',
    marginTop: 16,
    marginBottom: 18,
    marginInside: 16,
    marginOutside: 13,
    createdAt: '',
    updatedAt: '',
    ...overrides,
  };
}

let seq = 0;
function block(sectionId: string, blockType: DocumentBlock['blockType'], extra: Partial<DocumentBlock> = {}): DocumentBlock {
  seq++;
  return {
    id: `b-${seq}` as DocumentBlock['id'],
    sectionId,
    blockType,
    orderIndex: seq,
    contentText: '',
    contentJson: null,
    styleVariant: 'default' as DocumentBlock['styleVariant'],
    includeInToc: false,
    keepTogether: false,
    pageBreakBefore: false,
    pageBreakAfter: false,
    metadataJson: null,
    createdAt: '',
    updatedAt: '',
    ...extra,
  };
}

function chapter(id = 's-1'): DocumentSection {
  return {
    id: id as DocumentSection['id'],
    bookId: 'book-1',
    sectionType: 'CHAPTER',
    title: 'Capítulo 1',
    orderIndex: 0,
    includeInToc: true,
    startOnRightPage: false,
    settingsJson: null,
    createdAt: '',
    updatedAt: '',
  };
}

function snapshot(blocks: DocumentBlock[], s = settings(), dims: BookLayoutSnapshot['assetDimensionsById'] = {}): BookLayoutSnapshot {
  return {
    bookId: 'book-1',
    bookTitle: 'Prueba',
    layoutSettings: s,
    sections: [chapter()],
    blocksBySectionId: { 's-1': blocks },
    assetDimensionsById: dims,
  };
}

/** Métricas como en el navegador: 1 unidad = 1 px CSS. */
function browserMetrics(s: LayoutSettings) {
  return computeLayoutEngineMetricsForPreviewWidth(s, s.pageWidth * CSS_PX_PER_MM);
}

describe('geometría del motor', () => {
  it('la caja de texto es la hoja menos los márgenes (sin rellenos de preview)', () => {
    const box = getEngineContentBoxMm(settings());
    expect(box.contentWidthMm).toBeCloseTo(135.5 - 16 - 13, 5);
    expect(box.contentHeightMm).toBeCloseTo(211.7 - 16 - 18, 5);
  });

  it('en modo navegador 1 unidad = 1 px CSS (96 dpi)', () => {
    const m = browserMetrics(settings());
    expect(m.unitsPerMm).toBeCloseTo(96 / 25.4, 6);
    expect(m.pageBodyHeightUnits).toBe(Math.floor((211.7 - 34) * 96 / 25.4));
  });
});

describe('imágenes en el flujo', () => {
  const s = settings();
  const colMm = 135.5 - 16 - 13;

  it('ancho = % de la columna y alto según la proporción del asset', () => {
    const b = block('s-1', 'IMAGE', { contentJson: JSON.stringify({ assetId: 'a1', widthPercent: 50 }) });
    const r = buildPaginatedLayout(snapshot([b], s, { a1: { widthPx: 800, heightPx: 600 } }), {
      engineMetrics: browserMetrics(s),
    });
    const pl = r.pages[0].placements[0];
    expect(pl.imageBox?.widthMm).toBeCloseTo(colMm * 0.5, 4);
    expect(pl.imageBox?.heightMm).toBeCloseTo(colMm * 0.5 * 0.75, 4);
  });

  it('una imagen más alta que la página se reduce para caber', () => {
    const b = block('s-1', 'IMAGE', { contentJson: JSON.stringify({ assetId: 'tall' }) });
    const m = browserMetrics(s);
    const r = buildPaginatedLayout(snapshot([b], s, { tall: { widthPx: 500, heightPx: 2000 } }), { engineMetrics: m });
    const box = r.pages[0].placements[0].imageBox!;
    expect(box.heightMm * m.unitsPerMm!).toBeLessThanOrEqual(m.pageBodyHeightUnits);
    // Conserva la proporción 1:4
    expect(box.heightMm / box.widthMm).toBeCloseTo(4, 4);
  });

  it('sin dimensiones conocidas asume 4:3', () => {
    const b = block('s-1', 'IMAGE', { contentJson: JSON.stringify({ assetId: 'unknown' }) });
    const r = buildPaginatedLayout(snapshot([b], s), { engineMetrics: browserMetrics(s) });
    const box = r.pages[0].placements[0].imageBox!;
    expect(box.heightMm / box.widthMm).toBeCloseTo(0.75, 4);
  });

  it('la suma de alturas colocadas nunca supera el cuerpo de la página', () => {
    const m = browserMetrics(s);
    const text = 'Palabra '.repeat(60);
    const blocks = [
      block('s-1', 'HEADING_1', { contentText: 'Capítulo 01' }),
      block('s-1', 'IMAGE', { contentJson: JSON.stringify({ assetId: 'w' }) }),
      ...Array.from({ length: 6 }, () => block('s-1', 'PARAGRAPH', { contentText: text })),
      block('s-1', 'IMAGE', { contentJson: JSON.stringify({ assetId: 'p', caption: 'Pie de imagen' }) }),
      ...Array.from({ length: 6 }, () => block('s-1', 'PARAGRAPH', { contentText: text })),
    ];
    const r = buildPaginatedLayout(
      snapshot(blocks, s, { w: { widthPx: 1600, heightPx: 900 }, p: { widthPx: 690, heightPx: 1076 } }),
      { engineMetrics: m },
    );
    for (const p of r.pages) {
      expect(p.layoutMeta.usedContentUnits).toBeLessThanOrEqual(m.pageBodyHeightUnits + 3);
    }
  });
});

describe('bloque Lista', () => {
  const s = settings();
  const fakeMeasurer = {
    // Cada elemento mide 20 px; el resto de bloques, 18 px por renglón estimado.
    measureTextBlock: ({ text }: { text: string }) => ({ totalUnits: 18 * Math.max(1, Math.ceil(text.length / 60)), lineCount: 1 }),
    splitParagraph: () => null,
    measureHtml: (html: string) => (html.includes('class="li"') ? 20 : 30),
  };

  it('se parte entre páginas por elementos, sin perder ni repetir ninguno', () => {
    const items = Array.from({ length: 60 }, (_, i) => `- elemento ${i + 1}`).join('\n');
    const list = block('s-1', 'LIST', { contentText: items });
    const r = buildPaginatedLayout(snapshot([list], s), { engineMetrics: browserMetrics(s), textMeasurement: fakeMeasurer });
    const ranges = r.pages.flatMap(p => p.placements.filter(pl => pl.block?.id === list.id).map(pl => pl.listRange!));
    expect(ranges.length).toBeGreaterThan(1);
    expect(ranges[0]!.start).toBe(0);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.start).toBe(ranges[i - 1]!.end);
    expect(ranges[ranges.length - 1]!.end).toBe(60);
    for (const p of r.pages) {
      const used = p.placements.reduce((n, pl) => n + pl.estimatedUnits, 0);
      expect(used).toBeLessThanOrEqual(r.pageBodyHeightUnits);
    }
  });

  it('una lista corta va entera', () => {
    const list = block('s-1', 'LIST', { contentText: '1. a\n2. b\n3. c' });
    const r = buildPaginatedLayout(snapshot([list], s), { engineMetrics: browserMetrics(s), textMeasurement: fakeMeasurer });
    const pl = r.pages.flatMap(p => p.placements).find(x => x.block?.id === list.id)!;
    expect(pl.listRange).toEqual({ start: 0, end: 3 });
  });
});

describe('bloque Código', () => {
  const s = settings();
  const fakeMeasurer = {
    measureTextBlock: ({ text }: { text: string }) => ({ totalUnits: 18 * Math.max(1, Math.ceil(text.length / 60)), lineCount: 1 }),
    splitParagraph: () => null,
    measureHtml: () => 30,
    // 12 px por renglón + 20 px de caja (relleno) + márgenes del rol.
    measureHtmlParts: (html: string) => {
      const n = (html.match(/class="cl"/g) ?? []).length;
      const m = html.match(/margin-top:([\d.]+)pt;margin-bottom:([\d.]+)pt/);
      const margins = m ? (Number(m[1]) + Number(m[2])) * 96 / 72 : 0;
      return { total: n * 12 + 20 + margins, parts: Array(n).fill(12) };
    },
  };
  const code = (n: number) => Array.from({ length: n }, (_, i) => `SELECT ${i};`).join('\n');

  it('un bloque largo se parte por renglones, sin perder ninguno y con 3+ a cada lado', () => {
    const b = block('s-1', 'CODE', { contentText: code(120), contentJson: '{"language":"sql","variant":"code"}' });
    const r = buildPaginatedLayout(snapshot([b], s), { engineMetrics: browserMetrics(s), textMeasurement: fakeMeasurer });
    const ranges = r.pages.flatMap(p => p.placements.filter(pl => pl.block?.id === b.id).map(pl => pl.codeRange!));
    expect(ranges.length).toBeGreaterThan(1);
    expect(ranges[0]!.start).toBe(0);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.start).toBe(ranges[i - 1]!.end);
    expect(ranges[ranges.length - 1]!.end).toBe(120);
    for (const rg of ranges) expect(rg.end - rg.start).toBeGreaterThanOrEqual(3);
    for (const p of r.pages) {
      const used = p.placements.reduce((n, pl) => n + pl.estimatedUnits, 0);
      expect(used).toBeLessThanOrEqual(r.pageBodyHeightUnits);
    }
  });

  it('un bloque corto que no cabe pasa entero a la página siguiente', () => {
    const filler = block('s-1', 'PARAGRAPH', { contentText: 'x'.repeat(60 * 28) });
    const b = block('s-1', 'CODE', { contentText: code(20) });
    const r = buildPaginatedLayout(snapshot([filler, b], s), { engineMetrics: browserMetrics(s), textMeasurement: fakeMeasurer });
    const pls = r.pages.flatMap(p => p.placements).filter(pl => pl.block?.id === b.id);
    expect(pls.length).toBe(1);
    expect(pls[0]!.codeRange).toEqual({ start: 0, end: 20 });
  });

  it('el cuerpo del código se ajusta al ancho (A5 más pequeño que 7×10)', () => {
    const b = block('s-1', 'CODE', { contentText: code(3) });
    const a5 = settings({ pageWidth: 148, pageHeight: 210, marginInside: 18, marginOutside: 13 });
    const big = settings({ pageWidth: 178, pageHeight: 254, marginInside: 18, marginOutside: 18, bodyFontSize: 10.3 });
    const fa5 = buildPaginatedLayout(snapshot([b], a5), { engineMetrics: browserMetrics(a5), textMeasurement: fakeMeasurer })
      .pages.flatMap(p => p.placements).find(pl => pl.block?.id === b.id)!.codeFontPt!;
    const fbig = buildPaginatedLayout(snapshot([b], big), { engineMetrics: browserMetrics(big), textMeasurement: fakeMeasurer })
      .pages.flatMap(p => p.placements).find(pl => pl.block?.id === b.id)!.codeFontPt!;
    expect(fa5).toBeLessThan(fbig);
    expect(fa5).toBeGreaterThanOrEqual(6.5);
  });
});

describe('Caja y Tabla', () => {
  const s = settings();
  const fake = {
    measureTextBlock: ({ text }: { text: string }) => ({ totalUnits: 18 * Math.max(1, Math.ceil(text.length / 60)), lineCount: 1 }),
    splitParagraph: () => null,
    measureHtml: () => 30,
    measureHtmlParts: (html: string, selector: string) => {
      if (selector.includes('tr')) {
        const n = (html.match(/<tr>/g) ?? []).length; // cabecera + filas
        return { total: n * 20 + 16, parts: Array(n).fill(20) };
      }
      const n = (html.match(/class="cp"/g) ?? []).length;
      const label = html.includes('co-label') ? [14] : [];
      return { total: n * 40 + 14 + 30, parts: [...label, ...Array(n).fill(40)] };
    },
  };
  it('una tabla larga se parte por filas y no pierde ninguna', () => {
    const rows = Array.from({ length: 80 }, (_, i) => `| f${i} | v${i} |`).join('\n');
    const b = block('s-1', 'TABLE', { contentText: `| a | b |\n|---|---|\n${rows}` });
    const r = buildPaginatedLayout(snapshot([b], s), { engineMetrics: browserMetrics(s), textMeasurement: fake });
    const ranges = r.pages.flatMap(p => p.placements.filter(pl => pl.block?.id === b.id).map(pl => pl.tableRange!));
    expect(ranges.length).toBeGreaterThan(1);
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]!.start).toBe(ranges[i - 1]!.end);
    expect(ranges[ranges.length - 1]!.end).toBe(80);
    for (const p of r.pages) expect(p.placements.reduce((n, pl) => n + pl.estimatedUnits, 0)).toBeLessThanOrEqual(r.pageBodyHeightUnits);
  });
  it('una caja que no cabe al pie pasa entera a la página siguiente', () => {
    const filler = block('s-1', 'PARAGRAPH', { contentText: 'x'.repeat(60 * 26) });
    const c = block('s-1', 'CALLOUT', { contentText: 'Uno\n\nDos\n\nTres', contentJson: '{"kind":"nota"}' });
    const r = buildPaginatedLayout(snapshot([filler, c], s), { engineMetrics: browserMetrics(s), textMeasurement: fake });
    const pls = r.pages.flatMap(p => p.placements).filter(pl => pl.block?.id === c.id);
    expect(pls.length).toBe(1);
    expect(pls[0]!.calloutRange).toEqual({ start: 0, end: 3 });
  });
});

describe('estructura: Partes y reglas por sección', () => {
  const s = settings();
  it('una Parte ocupa su página completa y lista sus capítulos', () => {
    const part = { ...chapter('p1'), sectionType: 'PART', title: 'Parte I — Criterio', orderIndex: 0 } as DocumentSection;
    const c1 = { ...chapter('c1'), title: 'Capítulo 1 — Anatomía', orderIndex: 1 } as DocumentSection;
    const r = buildPaginatedLayout({
      bookId: 'book-1', bookTitle: 'Prueba', layoutSettings: s, sections: [part, c1],
      blocksBySectionId: { p1: [], c1: [block('c1', 'PARAGRAPH', { contentText: 'Hola' })] }, assetDimensionsById: {},
    });
    const partPage = r.pages.find(p => p.placements.some(pl => pl.syntheticType === 'PART'))!;
    expect(partPage.placements.length).toBe(1);
    expect(partPage.placements[0]!.fullPageComposition).toBe(true);
    expect(partPage.placements[0]!.partData!.chapters).toEqual([{ label: 'Capítulo 1', name: 'Anatomía' }]);
  });
  it('h2StartsPage: cada Título 2 abre página', () => {
    const sec = { ...chapter('s-1'), settingsJson: '{"h2StartsPage":true}' } as DocumentSection;
    const blocks = [block('s-1', 'HEADING_2', { contentText: 'Reto 1' }), block('s-1', 'PARAGRAPH', { contentText: 'a' }), block('s-1', 'HEADING_2', { contentText: 'Reto 2' })];
    const r = buildPaginatedLayout({ ...snapshot(blocks, s), sections: [sec] });
    const pageOf = (id: string) => r.pages.findIndex(p => p.placements.some(pl => pl.block?.id === id));
    expect(pageOf(blocks[2]!.id)).toBe(pageOf(blocks[0]!.id) + 1);
  });
});
