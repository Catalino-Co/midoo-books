import { describe, expect, it } from 'vitest';
import {
  matchesFilePattern,
  normalizeProjectManifest,
  parseDiagramsJson,
  safeRelativePath,
  type ProjectBundle,
} from './project-manifest';
import { buildProjectSections, stripFigureNumber } from './project-import';
import { parseSectionStructure } from './section-structure';
import { parseImageBlockContent } from './image-block-content';
import { isBlockAnchoredBottom } from './block-placement';
import { technicalLayout, TECHNICAL_FORMATS, getBookTemplate } from './book-templates';
import { parseComponentsConfig } from './components-config';
import { parseTocConfig } from './toc-model';
import { parseHeaderConfig } from './page-furniture';

describe('normalizeProjectManifest', () => {
  it('lee claves en español, Partes, anexos de varios archivos y reglas por sección', () => {
    const { manifest, errors, warnings } = normalizeProjectManifest({
      titulo: 'PostgreSQL Functions', autor: 'J. R.', formato: '6x9',
      portada: { imagen: 'tools/portada.svg', antetitulo: 'Guía' },
      contenido: [
        'portada', { legal: 'extras/legal.md' }, 'indice',
        { archivo: 'capitulos/00-*.md' },
        { parte: 'I', titulo: 'Criterio', subtitulo: 'Antes de escribir…' },
        { parte: 'Material de apoyo', titulo: 'Anexos' },
        { titulo: 'Anexo A — Solucionario', intro: 'Mis soluciones.', archivos: 'anexos/A/reto-*.md', cadaH2EnPagina: true },
        { archivo: 'anexos/E.md', h2EnIndice: false },
        { archivo: 'extras/autor.md', tipo: 'autor' },
      ],
    });
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(manifest.format).toBe('6x9');
    expect(manifest.template).toBe('technical');
    expect(manifest.cover.imagen).toBe('tools/portada.svg');
    expect(manifest.entries.map(e => e.kind)).toEqual(['cover', 'legal', 'toc', 'files', 'part', 'part', 'files', 'files', 'files']);
    expect(manifest.entries[4]).toMatchObject({ kind: 'part', label: 'Parte I', title: 'Criterio' });
    expect(manifest.entries[5]).toMatchObject({ kind: 'part', label: 'Material de apoyo', title: 'Anexos' });
    expect(manifest.entries[6]).toMatchObject({ kind: 'files', h2StartsPage: true, title: 'Anexo A — Solucionario' });
    expect(manifest.entries[7]).toMatchObject({ kind: 'files', tocHeadings: false });
    expect(manifest.entries[8]).toMatchObject({ kind: 'files', sectionType: 'AUTHOR_NOTE' });
  });

  it('avisa de formato y tipo desconocidos y exige título y contenido', () => {
    const r = normalizeProjectManifest({ formato: '5x8', contenido: [{ archivo: 'a.md', tipo: 'raro' }] });
    expect(r.errors).toContain('Falta «titulo».');
    expect(r.manifest.format).toBe('7x10');
    expect(r.warnings.join(' ')).toMatch(/5x8/);
    expect(r.warnings.join(' ')).toMatch(/raro/);
    expect(normalizeProjectManifest({ titulo: 'X' }).errors.join(' ')).toMatch(/contenido/);
  });
});

describe('rutas y patrones', () => {
  it('patrones con * y ?', () => {
    expect(matchesFilePattern('09-indices.md', '09-*.md')).toBe(true);
    expect(matchesFilePattern('10-indices.md', '0?-*.md')).toBe(false);
    expect(matchesFilePattern('reto-01.md', 'reto-*.md')).toBe(true);
    expect(matchesFilePattern('reto-01.md.bak', 'reto-*.md')).toBe(false);
  });
  it('rechaza rutas que salen de la carpeta', () => {
    expect(safeRelativePath('../secreto.md')).toBeNull();
    expect(safeRelativePath('/etc/passwd')).toBeNull();
    expect(safeRelativePath('C:\\x.md')).toBeNull();
    expect(safeRelativePath('./fuente//a.md')).toBe('fuente/a.md');
  });
  it('diagramas.json', () => {
    const r = parseDiagramsJson([{ match: 'B-tree', svg: '09.svg', caption: 'Figura 9.1 — Árbol' }, { match: 'x' }]);
    expect(r.diagrams).toHaveLength(1);
    expect(r.warnings).toHaveLength(1);
    expect(stripFigureNumber('Figura 9.1 — Buscar una fecha')).toBe('Buscar una fecha');
    expect(stripFigureNumber('Fig. 3 – Ciclo')).toBe('Ciclo');
  });
});

function bundle(): ProjectBundle {
  const { manifest } = normalizeProjectManifest({
    titulo: 'Libro', subtitulo: 'Sub', autor: 'Autora', lema: 'Lema',
    portada: { imagen: 'p.svg', edicion: 'Edición 2026' },
    contenido: [
      'portada', { legal: 'legal.md' }, 'indice',
      { parte: 'I', titulo: 'Criterio', subtitulo: 'Antes de escribir.' },
      { archivo: 'cap09.md' },
      { parte: 'Material de apoyo', titulo: 'Anexos' },
      { titulo: 'Anexo A — Solucionario', intro: 'Mis soluciones.', archivos: 'retos/*.md', cadaH2EnPagina: true },
      { archivo: 'glosario.md', h2EnIndice: false },
    ],
  });
  return {
    rootDir: '/p', manifestFile: '/p/libro.yaml', manifest,
    entryFiles: [[], ['legal.md'], [], [], ['cap09.md'], [], ['retos/reto-00.md', 'retos/reto-01.md'], ['glosario.md']],
    texts: {
      'legal.md': '**Libro**\n\n© 2026 Autora.',
      'cap09.md': [
        '# Capítulo 9 — Índices con criterio', '', '::: nivel', 'Nivel: Avanzado', ':::', '',
        'Texto con `código`.', '', '<!-- DIAGRAMA: B-tree de tres niveles sobre fecha -->', '',
        '<!-- DIAGRAMA: algo sin mapa -->', '', '::: rara', 'Caja sin estilo', ':::', '',
        '```sql', `SELECT ${'x'.repeat(100)};`, '```',
      ].join('\n'),
      'retos/reto-00.md': '## Reto #0 — Primero\n\nSolución.',
      'retos/reto-01.md': '## Reto #1 — Segundo\n\nOtra.',
      'glosario.md': '# Anexo E — Glosario\n\n## A\n\n**Agente**: definición.',
    },
    diagrams: [{ match: 'B-tree de tres niveles', file: '09-btree.svg', caption: 'Figura 9.1 — Buscar una fecha', path: '/p/09-btree.svg' }],
    fontPaths: [], coverPath: '/p/p.svg', errors: [], warnings: [],
  };
}

describe('buildProjectSections', () => {
  const r = buildProjectSections(bundle(), { diagrams: { '09-btree.svg': 'asset-diag' }, coverAssetId: 'asset-cover' }, {
    stripFigureNumbers: true, knownCalloutKinds: ['nota', 'cuidado'],
  });

  it('crea las secciones en el orden del manifiesto', () => {
    expect(r.sections.map(s => [s.sectionType, s.title])).toEqual([
      ['COVER', 'Portada'],
      ['RIGHTS', 'Legal'],
      ['TOC', 'Índice'],
      ['PART', 'Parte I — Criterio'],
      ['CHAPTER', 'Capítulo 9 — Índices con criterio'],
      ['PART', 'Anexos'],
      ['APPENDIX', 'Anexo A — Solucionario'],
      ['APPENDIX', 'Anexo E — Glosario'],
    ]);
  });

  it('portada con imagen, texto claro y autor al pie', () => {
    const cover = r.sections[0]!;
    expect(cover.settingsJson).toContain('light');
    expect(parseImageBlockContent(cover.blocks[0]!.contentJson!).assetId).toBe('asset-cover');
    const author = cover.blocks.find(b => b.contentText === 'Autora')!;
    expect(isBlockAnchoredBottom({ blockType: author.blockType, metadataJson: author.metadataJson ?? null })).toBe(true);
  });

  it('legal en letra de derechos y anclado al pie', () => {
    const legal = r.sections[1]!;
    expect(legal.blocks.every(b => b.styleVariant === 'rights')).toBe(true);
    expect(legal.blocks.every(b => isBlockAnchoredBottom({ blockType: b.blockType, metadataJson: b.metadataJson ?? null }))).toBe(true);
    expect(parseSectionStructure(legal.settingsJson).contentAtBottom).toBe(true);
  });

  it('Partes con subtítulo y etiqueta propia', () => {
    expect(parseSectionStructure(r.sections[3]!.settingsJson).subtitle).toBe('Antes de escribir.');
    expect(parseSectionStructure(r.sections[5]!.settingsJson).label).toBe('Material de apoyo');
  });

  it('diagramas a imagen sin «Figura N.M» y avisos', () => {
    const chap = r.sections[4]!;
    expect(chap.blocks[0]).toMatchObject({ blockType: 'HEADING_1' });
    const img = chap.blocks.find(b => b.blockType === 'IMAGE')!;
    expect(parseImageBlockContent(img.contentJson!).caption).toBe('Buscar una fecha');
    expect(chap.blocks.filter(b => b.blockType === 'IMAGE')).toHaveLength(1);
    expect(r.stats.diagramsPlaced).toBe(1);
    const w = r.warnings.join('\n');
    expect(w).toMatch(/algo sin mapa/);
    expect(w).toMatch(/«rara»/);
    expect(w).toMatch(/pasan de 90 caracteres/);
  });

  it('anexo de varios archivos con título, intro y reglas', () => {
    const a = r.sections[6]!;
    expect(a.blocks.map(b => b.blockType)).toEqual(['HEADING_1', 'PARAGRAPH', 'HEADING_2', 'PARAGRAPH', 'HEADING_2', 'PARAGRAPH']);
    expect(parseSectionStructure(a.settingsJson).h2StartsPage).toBe(true);
    expect(parseSectionStructure(r.sections[7]!.settingsJson).tocHeadings).toBe(false);
  });
});

describe('plantilla «Libro técnico»', () => {
  it('tres familias de formato con cuerpos proporcionales', () => {
    const big = technicalLayout('7x10');
    const a5 = technicalLayout('a5');
    expect(big.pageWidth).toBe(178);
    expect(a5.pageWidth).toBe(148);
    expect(a5.bodyFontSize!).toBeLessThan(big.bodyFontSize!);
    const sBig = JSON.parse(big.stylesJson!);
    const sA5 = JSON.parse(a5.stylesJson!);
    expect(sA5.HEADING_1.fontSize).toBeLessThan(sBig.HEADING_1.fontSize);
    expect(sBig.CODE.fontFamily).toContain('JetBrains Mono');
    expect(TECHNICAL_FORMATS.map(f => f.id)).toEqual(['7x10', '6x9', 'a5']);
  });

  it('cajas, índice y cabecera del libro de referencia', () => {
    const l = technicalLayout();
    const c = parseComponentsConfig(l.componentsConfigJson);
    expect(c.callouts.produccion!.label).toBe('EN LA PLANTA');
    expect(c.headings.chapterStyle).toBe('split');
    expect(c.figures.numbering).toBe('chapter');
    expect(parseTocConfig(l.tocConfigJson)).toMatchObject({ headings: 'all', labelColumn: true });
    expect(parseHeaderConfig(l.headerConfigJson)).toMatchObject({ content: 'label-title', hideOnFirstPage: true });
  });

  it('trae sus fuentes y un esqueleto con Parte, capítulo y anexo', () => {
    const t = getBookTemplate('technical');
    expect(t.fonts!.some(f => f.startsWith('inter-'))).toBe(true);
    const types = t.scaffold({ title: 'T', subtitle: '', author: 'A', year: 2026 }).map(s => s.sectionType);
    expect(types).toEqual(expect.arrayContaining(['COVER', 'RIGHTS', 'TOC', 'PART', 'CHAPTER', 'APPENDIX', 'AUTHOR_NOTE']));
  });
});
