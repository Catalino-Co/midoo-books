import { describe, expect, it } from 'vitest';
import { mergeSectionStructure, parseSectionStructure, sectionLabelParts, splitLabeledTitle } from './section-structure';
import { buildTocEntries } from './toc-generation';
import { parseTocConfig } from './toc-model';
import { parseMarkdownBookToSectionDrafts } from './markdown-book-import';
import { partPageData } from './page-layout-engine';
import { tocRowHtml } from './toc-html';
import { buildDefaultBookStyles } from './book-styles';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';

const sec = (id: string, title: string, sectionType = 'CHAPTER', settingsJson: string | null = null, orderIndex = 0) =>
  ({ id, bookId: 'b', sectionType, title, orderIndex, includeInToc: true, startOnRightPage: false, settingsJson, createdAt: '', updatedAt: '' }) as any;
const h2 = (id: string, sectionId: string, text: string, includeInToc = false) =>
  ({ id, sectionId, blockType: 'HEADING_2', orderIndex: 0, contentText: text, contentJson: null, styleVariant: 'default', includeInToc, keepTogether: false, pageBreakBefore: false, pageBreakAfter: false, metadataJson: null, createdAt: '', updatedAt: '' }) as any;

describe('estructura de sección', () => {
  it('etiqueta deducida del título o propia', () => {
    expect(splitLabeledTitle('Capítulo 9 — Índices con criterio')).toEqual({ label: 'Capítulo 9', name: 'Índices con criterio' });
    expect(sectionLabelParts(sec('a', 'Anexo C — Cheat sheet'))).toEqual({ label: 'Anexo C', name: 'Cheat sheet' });
    expect(sectionLabelParts(sec('a', 'Prólogo'))).toEqual({ label: null, name: 'Prólogo' });
    expect(sectionLabelParts(sec('a', 'Mi capítulo', 'CHAPTER', '{"label":"Lección 3"}'))).toEqual({ label: 'Lección 3', name: 'Mi capítulo' });
  });
  it('se guarda sin pisar otras claves', () => {
    const json = mergeSectionStructure('{"pageBackground":"none"}', { label: 'Parte I', subtitle: 'Sub', h2StartsPage: true, tocHeadings: false });
    expect(JSON.parse(json!)).toEqual({ pageBackground: 'none', label: 'Parte I', subtitle: 'Sub', h2StartsPage: true, tocHeadings: false });
    expect(parseSectionStructure(json)).toEqual({ label: 'Parte I', subtitle: 'Sub', h2StartsPage: true, tocHeadings: false, contentAtBottom: false });
  });
});

describe('índice de dos niveles', () => {
  const sections = [sec('p1', 'Parte I — Criterio', 'PART', null, 0), sec('c1', 'Capítulo 1 — Anatomía', 'CHAPTER', null, 1), sec('g', 'Anexo E — Glosario', 'APPENDIX', '{"tocHeadings":false}', 2)];
  const blocks = { c1: [h2('x', 'c1', '1.1 Cuando una función…', true), h2('y', 'c1', '1.2 Otra')], g: [h2('z', 'g', 'A')] };
  it('Partes, secciones y Títulos 2 según el modo', () => {
    const all = buildTocEntries({ sections, pages: [], blocksBySectionId: blocks, config: parseTocConfig('{"headings":"all"}') });
    expect(all.map(e => [e.kind, e.numberLabel ?? null, e.name])).toEqual([
      ['part', 'Parte I', 'Criterio'], ['section', 'Capítulo 1', 'Anatomía'], ['heading', null, '1.1 Cuando una función…'],
      ['heading', null, '1.2 Otra'], ['section', 'Anexo E', 'Glosario'],
    ]);
    const marked = buildTocEntries({ sections, pages: [], blocksBySectionId: blocks, config: parseTocConfig(null) });
    expect(marked.filter(e => e.kind === 'heading').map(e => e.name)).toEqual(['1.1 Cuando una función…']);
  });
  it('fila con columna de etiqueta', () => {
    const html = tocRowHtml({ label: 'Capítulo 1 — Anatomía', pageNumberVisible: '30', level: 1, kind: 'section', numberLabel: 'Capítulo 1', name: 'Anatomía' },
      buildDefaultBookStyles(DEFAULT_LAYOUT_SETTINGS), { showDotLeaders: true, labelColumn: true });
    expect(html).toContain('flex:0 0 22mm');
    expect(html).toContain('Anatomía');
  });
});

describe('Partes', () => {
  it('la página de Parte lista los capítulos hasta la siguiente Parte', () => {
    const p1 = sec('p1', 'Parte I — Criterio y diseño', 'PART', '{"subtitle":"Antes de escribir funciones"}');
    const following = [sec('c1', 'Capítulo 1 — Anatomía'), sec('c2', 'Capítulo 2 — El contrato'), sec('p2', 'Parte II — Ejecución', 'PART'), sec('c3', 'Capítulo 3 — X')];
    expect(partPageData(p1, [], following)).toEqual({
      label: 'Parte I', title: 'Criterio y diseño', subtitle: 'Antes de escribir funciones',
      chapters: [{ label: 'Capítulo 1', name: 'Anatomía' }, { label: 'Capítulo 2', name: 'El contrato' }],
    });
  });
  it('el importador de libro crea Partes con subtítulo y títulos visibles', () => {
    const md = '# Parte I — Criterio\n\n*Antes de escribir funciones.*\n\n# Capítulo 1 — Anatomía\n\nTexto.';
    const d = parseMarkdownBookToSectionDrafts(md, { titleBlocks: true });
    expect(d.map(x => x.sectionType)).toEqual(['PART', 'CHAPTER']);
    expect(parseSectionStructure(d[0]!.settingsJson).subtitle).toBe('Antes de escribir funciones.');
    expect(d[0]!.blockDrafts).toEqual([]);
    expect(d[1]!.blockDrafts[0]).toEqual({ blockType: 'HEADING_1', contentText: 'Capítulo 1 — Anatomía' });
  });
});
