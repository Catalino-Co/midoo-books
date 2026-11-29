import { describe, expect, it } from 'vitest';
import type { DocumentBlock } from '$lib/core/domain/block';
import { paragraphTreatments, wrapLeadingWords } from './paragraph-typography';
import { DEFAULT_TYPOGRAPHY_CONFIG, parseTypographyConfig, serializeTypographyConfig } from './typography-config';
import { isValidIsbn, normalizeIsbn, parsePublicationMetadata, serializePublicationMetadata, splitKeywords } from './publication-metadata';
import { accessibilitySummary, epubIdentifier, epubMetadataLines } from './epub-metadata';
import { epubDesignCss, epubMatter, epubSectionType, indentEm } from './epub-design';
import { buildDefaultBookStyles, buildBookStyleCss } from './book-styles';
import { DEFAULT_COMPONENTS_CONFIG } from './components-config';
import { textBlockCss, textBlockInnerHtml } from './block-render-css';
import { getBookTemplate, novelLayout, NOVEL_FORMATS } from './book-templates';
import { parseHeaderConfig } from './page-furniture';

let n = 0;
function blk(blockType: DocumentBlock['blockType'], extra: Partial<DocumentBlock> = {}): DocumentBlock {
  return {
    id: `b${++n}`, sectionId: 's', blockType, contentText: 'Texto de prueba con varias palabras.',
    contentJson: null, metadataJson: null, styleVariant: 'default', orderIndex: n,
    includeInToc: false, keepTogether: false, pageBreakBefore: false, pageBreakAfter: false,
    createdAt: '', updatedAt: '', ...extra,
  } as DocumentBlock;
}
const justify = () => 'justify' as const;

describe('paragraphTreatments', () => {
  it('sangra los párrafos que siguen a otro párrafo, no el primero tras título o separador', () => {
    const blocks = [blk('HEADING_1'), blk('PARAGRAPH'), blk('PARAGRAPH'), blk('PARAGRAPH'), blk('SEPARATOR'), blk('PARAGRAPH'), blk('PARAGRAPH')];
    const t = paragraphTreatments(blocks, 'CHAPTER', 5, DEFAULT_TYPOGRAPHY_CONFIG, justify);
    expect(t.has(blocks[1]!.id)).toBe(false);
    expect(t.get(blocks[2]!.id)).toEqual({ indentMm: 5, leadSmallCaps: 0 });
    expect(t.get(blocks[3]!.id)?.indentMm).toBe(5);
    expect(t.has(blocks[5]!.id)).toBe(false);
    expect(t.get(blocks[6]!.id)?.indentMm).toBe(5);
  });

  it('con «sangrar también el primero» sangra todos; sin sangría no hay nada', () => {
    const blocks = [blk('HEADING_1'), blk('PARAGRAPH'), blk('PARAGRAPH')];
    const all = paragraphTreatments(blocks, 'CHAPTER', 4, { ...DEFAULT_TYPOGRAPHY_CONFIG, indentFirstParagraph: true }, justify);
    expect(all.size).toBe(2);
    expect(paragraphTreatments(blocks, 'CHAPTER', 0, DEFAULT_TYPOGRAPHY_CONFIG, justify).size).toBe(0);
  });

  it('versalitas en el primer párrafo de capítulo (sin sangría) y nada en créditos ni centrados', () => {
    const blocks = [blk('HEADING_1'), blk('PARAGRAPH'), blk('PARAGRAPH')];
    const cfg = { ...DEFAULT_TYPOGRAPHY_CONFIG, chapterOpening: 'small-caps' as const, smallCapsWords: 3 };
    const t = paragraphTreatments(blocks, 'CHAPTER', 5, cfg, justify);
    expect(t.get(blocks[1]!.id)).toEqual({ indentMm: 0, leadSmallCaps: 3 });
    expect(t.get(blocks[2]!.id)).toEqual({ indentMm: 5, leadSmallCaps: 0 });
    expect(paragraphTreatments(blocks, 'APPENDIX', 5, cfg, justify).get(blocks[1]!.id)).toBeUndefined();
    expect(paragraphTreatments(blocks, 'RIGHTS', 5, cfg, justify).size).toBe(0);
    expect(paragraphTreatments(blocks, 'CHAPTER', 5, DEFAULT_TYPOGRAPHY_CONFIG, () => 'center').size).toBe(0);
  });

  it('ignora variantes (derechos, dedicatoria) y párrafos anclados al pie', () => {
    const blocks = [blk('PARAGRAPH'), blk('PARAGRAPH', { styleVariant: 'rights' }), blk('PARAGRAPH'),
      blk('PARAGRAPH', { metadataJson: JSON.stringify({ placement: { anchor: 'bottom' } }) })];
    const t = paragraphTreatments(blocks, 'CHAPTER', 5, DEFAULT_TYPOGRAPHY_CONFIG, justify);
    expect(t.has(blocks[1]!.id)).toBe(false);
    expect(t.has(blocks[2]!.id)).toBe(false); // le precede una variante: empieza «bloque»
    expect(t.has(blocks[3]!.id)).toBe(false);
  });
});

describe('versalitas y sangría en el HTML', () => {
  it('envuelve las primeras palabras sin romper el anidado', () => {
    const html = wrapLeadingWords('Era <em>una noche</em> oscura y fría', 3);
    expect(html).toBe('<span class="lead-sc" style="font-variant:small-caps;letter-spacing:0.04em">Era </span><em><span class="lead-sc" style="font-variant:small-caps;letter-spacing:0.04em">una noche</span></em> oscura y fría');
    expect(wrapLeadingWords('Hola', 0)).toBe('Hola');
  });
  it('textBlockCss: sangría salvo en la continuación de página; inner HTML con versalitas', () => {
    const P = { ...buildDefaultBookStyles({ bodyFontSize: 11, bodyLineHeight: 1.4, paragraphSpacing: 0 }).PARAGRAPH, textIndent: 4.5, leadSmallCaps: 2 };
    expect(textBlockCss('PARAGRAPH', P)).toContain('text-indent:4.5mm');
    expect(textBlockCss('PARAGRAPH', P, { continuedFromPreviousPage: true })).not.toContain('text-indent');
    expect(textBlockInnerHtml('Dos palabras más', P)).toContain('lead-sc');
    expect(textBlockInnerHtml('Dos palabras más', P, true)).not.toContain('lead-sc');
    expect(buildBookStyleCss({ ...P, textIndent: 0 })).not.toContain('text-indent');
  });
  it('configuración de tipografía', () => {
    const c = parseTypographyConfig(serializeTypographyConfig({ indentFirstParagraph: true, chapterOpening: 'small-caps', smallCapsWords: 40 }));
    expect(c).toEqual({ indentFirstParagraph: true, chapterOpening: 'small-caps', smallCapsWords: 12 });
    expect(parseTypographyConfig('roto')).toEqual(DEFAULT_TYPOGRAPHY_CONFIG);
  });
});

describe('datos de publicación', () => {
  it('valida ISBN-13 e ISBN-10 con dígito de control', () => {
    expect(isValidIsbn('978-84-376-0494-7')).toBe(true);
    expect(isValidIsbn('978-84-376-0494-8')).toBe(false);
    expect(isValidIsbn('0-306-40615-2')).toBe(true);
    expect(isValidIsbn('')).toBe(true);
    expect(normalizeIsbn('978 84-376 0494 7')).toBe('9788437604947');
  });
  it('guarda solo lo que tiene valor y separa palabras clave', () => {
    expect(splitKeywords('novela, Roma;  misterio\n')).toEqual(['novela', 'Roma', 'misterio']);
    const m = parsePublicationMetadata(JSON.stringify({ publisher: ' Midoo ', keywords: 'a, b' }));
    expect(m.publisher).toBe('Midoo');
    expect(m.keywords).toEqual(['a', 'b']);
    expect(serializePublicationMetadata(parsePublicationMetadata(null))).toBeNull();
  });
});

describe('metadatos del EPUB', () => {
  const book = { id: 'abc-123', title: 'La ciudad', subtitle: 'Una novela', authorName: 'Ana Pérez', description: 'Resumen & más', languageCode: 'es' };
  const pub = parsePublicationMetadata(JSON.stringify({
    isbn: '978-84-376-0494-7', isbnPrint: '0-306-40615-2', publisher: 'Midoo', publicationDate: '2026-11-29',
    seriesName: 'Trilogía', seriesNumber: '2', keywords: ['novela', 'Roma'],
  }));
  const facts = { hasImages: true, allImagesHaveAlt: true, hasTables: false };

  it('usa el ISBN como identificador y, sin él, un urn:uuid', () => {
    expect(epubIdentifier(book, pub)).toBe('urn:isbn:9788437604947');
    expect(epubIdentifier(book, parsePublicationMetadata(null))).toBe('urn:uuid:abc-123');
  });

  it('incluye títulos, autor con rol, editorial, serie y accesibilidad', () => {
    const xml = epubMetadataLines(book, pub, facts, '2026-11-29T10:00:00Z').join('\n');
    expect(xml).toContain('<meta refines="#subtitle" property="title-type">subtitle</meta>');
    expect(xml).toContain('<meta refines="#creator" property="role" scheme="marc:relators">aut</meta>');
    expect(xml).toContain('<dc:publisher>Midoo</dc:publisher>');
    expect(xml).toContain('<dc:description>Resumen &amp; más</dc:description>');
    expect(xml).toContain('<meta refines="#series" property="group-position">2</meta>');
    expect(xml).toContain('<dc:source>urn:isbn:0306406152</dc:source>');
    for (const p of ['schema:accessMode', 'schema:accessibilityFeature', 'schema:accessibilityHazard', 'schema:accessibilitySummary']) expect(xml).toContain(p);
    expect(xml).toContain('>alternativeText<');
    expect(xml).toContain('<meta property="dcterms:modified">2026-11-29T10:00:00Z</meta>');
  });

  it('si faltan textos alternativos, lo dice y pide modo visual', () => {
    const f2 = { ...facts, allImagesHaveAlt: false };
    expect(accessibilitySummary(parsePublicationMetadata(null), f2, 'es')).toMatch(/no tienen texto alternativo/);
    expect(epubMetadataLines(book, pub, f2, 'x').join('\n')).toContain('<meta property="schema:accessModeSufficient">textual,visual</meta>');
  });
});

describe('diseño del EPUB', () => {
  const roles = buildDefaultBookStyles({ bodyFontSize: 11, bodyLineHeight: 1.4, paragraphSpacing: 0 });
  it('lleva sangría, alineación y títulos partidos', () => {
    const css = epubDesignCss(roles, { ...DEFAULT_COMPONENTS_CONFIG, headings: { ...DEFAULT_COMPONENTS_CONFIG.headings, chapterStyle: 'split', rule: false } }, { firstLineIndentMm: 4.6 });
    expect(css).toMatch(/p\.ind \{ text-indent: 1\.18\d*em; \}/);
    expect(css).toContain('h1.chap .chap-label');
    expect(css).not.toContain('h1.chap { border-bottom');
    expect(css).toMatch(/^p \{ line-height/m);
    expect(indentEm(3.88, 11)).toBeCloseTo(1, 1);
  });
  it('semántica de secciones', () => {
    expect(epubMatter('RIGHTS')).toBe('frontmatter');
    expect(epubMatter('CHAPTER')).toBe('bodymatter');
    expect(epubMatter('APPENDIX')).toBe('backmatter');
    expect(epubSectionType('RIGHTS')).toBe('copyright-page');
    expect(epubSectionType('SPECIAL')).toBeNull();
  });
});

describe('plantilla «Novela»', () => {
  it('formatos con sangría, versalitas, sin espacio entre párrafos y apertura baja', () => {
    expect(NOVEL_FORMATS.map(f => f.id)).toEqual(['5.5x8.5', '5x8', '6x9', 'a5']);
    const l = novelLayout('5x8');
    expect(l.pageWidth).toBe(127);
    expect(l.firstLineIndent!).toBeGreaterThan(3);
    expect(parseTypographyConfig(l.typographyConfigJson).chapterOpening).toBe('small-caps');
    const st = JSON.parse(l.stylesJson!);
    expect(st.PARAGRAPH.marginBottom).toBe(0);
    expect(st.HEADING_1.marginTop).toBeGreaterThan(100);
    expect(st.HEADING_1.textAlign).toBe('center');
    expect(parseHeaderConfig(l.headerConfigJson)).toMatchObject({ content: 'alternate', hideOnFirstPage: true });
  });
  it('trae su fuente y un esqueleto con portadilla, créditos, capítulos y separador', () => {
    const t = getBookTemplate('novel');
    expect(t.fonts!.every(f => f.startsWith('eb-garamond'))).toBe(true);
    const sc = t.scaffold({ title: 'T', subtitle: '', author: 'A', year: 2026 });
    expect(sc.map(s => s.sectionType)).toEqual(['TITLE_PAGE', 'RIGHTS', 'DEDICATION', 'TOC', 'CHAPTER', 'CHAPTER', 'AUTHOR_NOTE']);
    expect(sc[4]!.blocks.some(b => b.blockType === 'SEPARATOR')).toBe(true);
  });
});

describe('importar cambios de escena', () => {
  it('«* * *» → asterismo; «---» → filete', async () => {
    const { parseMarkdownToBlockDrafts } = await import('./markdown-to-blocks');
    const d = parseMarkdownToBlockDrafts('Uno.\n\n* * *\n\nDos.\n\n---\n\nTres.');
    const seps = d.filter(b => b.blockType === 'SEPARATOR');
    expect(seps[0]!.contentJson).toContain('asterism');
    expect(seps[1]!.contentJson ?? null).toBeNull();
  });
});

describe('raya pegada a su palabra', () => {
  it('«—dijo» y «Tomás—.» no se separan; el texto visible no cambia', async () => {
    const { renderInlineHtml } = await import('./inline-markdown');
    const html = renderInlineHtml('—Ven —dijo Tomás—. Ya es tarde — o no.');
    expect(html).toContain('<span style="white-space:nowrap">—Ven</span>');
    expect(html).toContain('<span style="white-space:nowrap">—dijo</span>');
    expect(html).toContain('<span style="white-space:nowrap">Tomás—.</span>');
    expect(html).toContain(' — o no.'); // raya suelta entre espacios: se queda como está
    expect(html.replace(/<[^>]+>/g, '')).toBe('—Ven —dijo Tomás—. Ya es tarde — o no.');
    expect(renderInlineHtml('*—Sí* —dijo.', { bare: true })).toContain('<span class="nw">—dijo.</span>');
  });
});
