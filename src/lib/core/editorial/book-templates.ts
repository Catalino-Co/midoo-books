/**
 * book-templates.ts — plantillas de libro: diseño (maqueta + estilos) y esqueleto
 * de contenido de ejemplo.
 *
 *   - «Novela ilustrada»: 135,5 × 211,7 mm (384 × 600 pt, como «Caminando con el
 *     Nazareno»), aperturas a sangre, título centrado con floritura, folio «— 7 —»,
 *     guionización.
 *   - «Devocional»: mismo formato, papel con cuadrícula tenue, etiqueta «Día {n}»,
 *     cita bíblica anclada al pie, página de oración y laurel en el pie, sin folio.
 *
 *   - «Novela»: solo texto, EB Garamond, sangría de primera línea sin espacio entre
 *     párrafos, apertura de capítulo a un tercio de página, versalitas al empezar,
 *     separador de escena «⁂», cabecera libro/capítulo. 5×8, 5,5×8,5, 6×9 in y A5.
 *   - «Libro técnico»: el diseño de «PostgreSQL Functions» (Source Serif 4, Inter y
 *     JetBrains Mono, código oscuro, 9 tipos de caja, Partes, índice de dos niveles,
 *     cabecera «etiqueta | título»). Tres familias de formato: 7 × 10 in, 6 × 9 in y A5;
 *     márgenes y cuerpos se ajustan a cada una. Trae sus fuentes (content/fonts, OFL).
 *
 * TypeScript puro: book-templates.service.ts lo aplica con los servicios existentes.
 * Fuentes: se pide 'Quattrocento' primero; si el libro no la tiene importada, se usa
 * Georgia.
 */

import type { BlockStyleVariant, BlockType } from '$lib/core/domain/block';
import type { SectionType } from '$lib/core/domain/section';
import type { UpdateLayoutSettingsInput } from '$lib/core/domain/layout';
import {
  buildDefaultBookStyles,
  deriveMinorHeadingStyle,
  serializeBookStyles,
  type BookStyleDefinition,
  type BookStyleMap,
  type BookStyleRole,
} from './book-styles';
import { serializeFooterConfig, serializeHeaderConfig } from './page-furniture';
import { mergeSectionDecoration, serializePageBackground } from './page-decoration';
import { serializeChapterOpeningContent, EMPTY_CHAPTER_OPENING_CONTENT } from './chapter-opening-content';
import { serializeTitlePageContent } from './title-page-content';
import { serializeImageBlockContent, EMPTY_IMAGE_BLOCK_CONTENT } from './image-block-content';
import { serializeSeparatorContent } from './separator-content';
import { serializeBadgeContent, serializeVerseContent, DEFAULT_BADGE_CONTENT } from './composite-blocks';
import { mergeAnchorIntoMetadata } from './block-placement';
import { mergeLayoutIntoMetadata } from './block-layout';
import { serializeTocConfig } from './toc-model';
import { serializeTypographyConfig } from './typography-config';
import { serializeCodeConfig, serializeCodeContent, DEFAULT_CODE_CONFIG } from './code-content';
import { DEFAULT_COMPONENTS_CONFIG, serializeComponentsConfig } from './components-config';
import { serializeCalloutContent } from './callout-html';
import { mergeSectionStructure } from './section-structure';
import type { PageSizePresetId } from '$lib/core/domain/layout';

export type BookTemplateId = 'blank' | 'novel' | 'illustrated-novel' | 'devotional' | 'technical';

export interface TemplateBlock {
  blockType: BlockType;
  contentText?: string;
  contentJson?: string | null;
  metadataJson?: string | null;
  styleVariant?: BlockStyleVariant;
}

export interface TemplateSection {
  sectionType: SectionType;
  title: string;
  includeInToc: boolean;
  startOnRightPage: boolean;
  settingsJson?: string | null;
  blocks: TemplateBlock[];
}

export interface TemplateContext {
  title: string;
  subtitle: string;
  author: string;
  year: number;
}

/** Familia de formato de una plantilla (tamaño + márgenes + cuerpos). */
export interface TemplateFormat {
  id: string;
  label: string;
}

export interface BookTemplateLayoutOptions {
  /** Id de TemplateFormat; sin él, el primero de `formats`. */
  format?: string;
}

export interface BookTemplate {
  id: BookTemplateId;
  label: string;
  description: string;
  /** Familias de formato que ofrece la plantilla (la primera es la de por defecto). */
  formats?: TemplateFormat[];
  /** Archivos de content/fonts que la plantilla añade al libro. */
  fonts?: string[];
  /** Ajustes de maqueta (incluye stylesJson ya serializado). Vacío en «blank». */
  layout(opts?: BookTemplateLayoutOptions): UpdateLayoutSettingsInput;
  /** Secciones y bloques de ejemplo. */
  scaffold(ctx: TemplateContext): TemplateSection[];
}

// ─── utilidades ──────────────────────────────────────────────────────────────

/** 384 × 600 pt en mm. */
const EBOOK_WIDTH_MM = 135.5;
const EBOOK_HEIGHT_MM = 211.7;
const SERIF_STACK = "'Quattrocento', Georgia, 'Times New Roman', serif";

type StyleOverrides = Partial<Record<BookStyleRole, Partial<BookStyleDefinition>>>;

function buildStyles(base: { bodyFontSize: number; bodyLineHeight: number; paragraphSpacing: number }, o: StyleOverrides): string {
  const d = buildDefaultBookStyles(base);
  const merged = { ...d } as BookStyleMap;
  for (const [role, patch] of Object.entries(o) as [BookStyleRole, Partial<BookStyleDefinition>][]) {
    merged[role] = { ...d[role], ...patch };
  }
  // H5/H6 siguen al H4 de la plantilla salvo que la plantilla los defina.
  if (!o.HEADING_5) merged.HEADING_5 = deriveMinorHeadingStyle(merged.HEADING_4, 5);
  if (!o.HEADING_6) merged.HEADING_6 = deriveMinorHeadingStyle(merged.HEADING_4, 6);
  return serializeBookStyles(merged);
}

const align = (textAlign: 'left' | 'center' | 'right' | 'justify') =>
  mergeLayoutIntoMetadata(null, { textAlign, widthMode: 'full', emphasis: 'normal' });
const anchored = (meta: string | null = null) => mergeAnchorIntoMetadata(meta, 'bottom');

const p = (text: string, styleVariant?: BlockStyleVariant): TemplateBlock =>
  ({ blockType: 'PARAGRAPH', contentText: text, ...(styleVariant ? { styleVariant } : {}) });
const emptyImage = (extra: Partial<typeof EMPTY_IMAGE_BLOCK_CONTENT> = {}): TemplateBlock => ({
  blockType: 'IMAGE',
  contentJson: serializeImageBlockContent({ ...EMPTY_IMAGE_BLOCK_CONTENT, ...extra }),
});

/** Portadas de novela: ilustración oscura con texto claro (se cambia en la sección). */
const LIGHT_TEXT = mergeSectionDecoration(null, { background: 'inherit', textTone: 'light' });

const LOREM_NOVEL = [
  'El amanecer llegó despacio sobre el valle. Nadie en la aldea imaginaba que aquel día cambiaría la historia de todos; ni siquiera ella, que caminaba hacia el pozo con el cántaro vacío y la cabeza llena de preguntas.',
  'Sustituye este texto por tu primer capítulo. Puedes pegarlo entero o importar un archivo Markdown desde el menú de la sección: cada línea en blanco crea un párrafo nuevo.',
];

// ─── Plantillas ──────────────────────────────────────────────────────────────

const BLANK: BookTemplate = {
  id: 'blank',
  label: 'En blanco',
  description: 'A5 con los ajustes por defecto y sin contenido.',
  layout: () => ({}),
  scaffold: () => [],
};

const ILLUSTRATED_NOVEL: BookTemplate = {
  id: 'illustrated-novel',
  label: 'Novela ilustrada',
  description: '135,5 × 211,7 mm. Aperturas de capítulo a sangre, título centrado con floritura, ilustraciones en el texto y folio «— 7 —».',
  layout: () => {
    const base = { bodyFontSize: 10.5, bodyLineHeight: 1.5, paragraphSpacing: 5 };
    return {
      pageSizePreset: 'CUSTOM',
      pageUnit: 'mm',
      pageWidth: EBOOK_WIDTH_MM,
      pageHeight: EBOOK_HEIGHT_MM,
      marginTop: 17,
      marginBottom: 19,
      marginInside: 16,
      marginOutside: 13,
      facingPages: true,
      bleedMm: 3.2,
      bodyFontFamily: SERIF_STACK,
      headingFontFamily: SERIF_STACK,
      ...base,
      showPageNumbers: true,
      frontmatterNumberingStyle: 'none',
      showFooter: true,
      showHeader: false,
      hyphenate: true,
      footerConfigJson: serializeFooterConfig({ folioStyle: 'dashes', position: 'center', ornament: 'none' }),
      headerConfigJson: serializeHeaderConfig({ content: 'alternate', position: 'outside', uppercase: true, hideOnFirstPage: false }),
      pageBackgroundJson: null,
      stylesJson: buildStyles(base, {
        TITLE: { fontSize: 26, textTransform: 'uppercase', letterSpacing: 0.04, lineHeight: 1.08, maxWidth: 90 },
        HEADING_1: { fontSize: 18, textAlign: 'center', fontWeight: 700, marginTop: 6, marginBottom: 2, lineHeight: 1.2 },
        HEADING_4: { fontSize: 9, textAlign: 'center', textTransform: 'uppercase', letterSpacing: 0.18, fontWeight: 500, marginTop: 14, marginBottom: 4 },
        CHAPTER_OPENING_LABEL: { fontSize: 11, letterSpacing: 0.14, textTransform: 'uppercase', fontWeight: 500 },
        CHAPTER_OPENING_TITLE: { fontSize: 24, lineHeight: 1.1 },
        CENTERED_PHRASE: { fontSize: 10.5, marginTop: 8, marginBottom: 8 },
      }),
    };
  },
  scaffold: (ctx) => [
    {
      sectionType: 'COVER', title: 'Portada', includeInToc: false, startOnRightPage: false,
      settingsJson: LIGHT_TEXT,
      blocks: [
        emptyImage({ altText: 'Ilustración de portada' }),
        { blockType: 'HEADING_1', contentText: ctx.title },
        ...(ctx.subtitle ? [{ blockType: 'CENTERED_PHRASE' as const, contentText: ctx.subtitle }] : []),
        { blockType: 'CENTERED_PHRASE', contentText: ctx.author || 'Nombre del autor', metadataJson: anchored() },
      ],
    },
    {
      sectionType: 'TITLE_PAGE', title: 'Portadilla', includeInToc: false, startOnRightPage: true,
      blocks: [{
        blockType: 'TITLE_PAGE',
        contentJson: serializeTitlePageContent({
          seriesLabel: '', title: ctx.title, subtitle: ctx.subtitle,
          authorLine: ctx.author, publisherInfo: '', textAlign: 'center',
        }),
      }],
    },
    {
      sectionType: 'RIGHTS', title: 'Créditos', includeInToc: false, startOnRightPage: false,
      blocks: [
        p(`© ${ctx.year} ${ctx.author || 'Autor'}. Todos los derechos reservados.`, 'rights'),
        p('Ninguna parte de este libro puede ser reproducida sin permiso escrito del autor.', 'rights'),
      ],
    },
    {
      sectionType: 'DEDICATION', title: 'Dedicatoria', includeInToc: false, startOnRightPage: true,
      blocks: [p('A quienes siguen caminando.', 'dedication')],
    },
    { sectionType: 'TOC', title: 'Índice', includeInToc: false, startOnRightPage: true, blocks: [] },
    ...[1, 2].map((n): TemplateSection => ({
      sectionType: 'CHAPTER', title: `Título del capítulo ${n}`, includeInToc: true, startOnRightPage: false,
      blocks: [
        {
          blockType: 'CHAPTER_OPENING',
          contentJson: serializeChapterOpeningContent({
            ...EMPTY_CHAPTER_OPENING_CONTENT,
            chapterLabel: `Capítulo ${n}`,
            title: `Título del capítulo ${n}`,
            textPosition: 'bottom-left',
            overlay: true,
            bleed: true,
            startOn: 'left',
          }),
        },
        { blockType: 'HEADING_4', contentText: `Capítulo ${n}` },
        { blockType: 'HEADING_1', contentText: `Título del capítulo ${n}` },
        { blockType: 'SEPARATOR', contentJson: serializeSeparatorContent({ ornament: 'flourish' }) },
        p(LOREM_NOVEL[0]),
        emptyImage({ widthPercent: 75 }),
        p(LOREM_NOVEL[1]),
      ],
    })),
    {
      sectionType: 'BACK_COVER', title: 'Contraportada', includeInToc: false, startOnRightPage: false,
      settingsJson: LIGHT_TEXT,
      blocks: [
        emptyImage({ altText: 'Ilustración de contraportada' }),
        p('Escribe aquí la sinopsis de la contraportada: dos o tres párrafos que inviten a leer.'),
        { blockType: 'CENTERED_PHRASE', contentText: ctx.author || '', metadataJson: anchored() },
      ],
    },
  ],
};

const DEVOTIONAL: BookTemplate = {
  id: 'devotional',
  label: 'Devocional',
  description: '135,5 × 211,7 mm. Papel con cuadrícula, etiqueta «Día N», cita bíblica al pie, página de oración y laurel en cada página.',
  layout: () => {
    const base = { bodyFontSize: 9.5, bodyLineHeight: 1.75, paragraphSpacing: 8 };
    return {
      pageSizePreset: 'CUSTOM',
      pageUnit: 'mm',
      pageWidth: EBOOK_WIDTH_MM,
      pageHeight: EBOOK_HEIGHT_MM,
      marginTop: 18,
      marginBottom: 30,
      marginInside: 13,
      marginOutside: 13,
      facingPages: false,
      bleedMm: 3.2,
      bodyFontFamily: SERIF_STACK,
      headingFontFamily: SERIF_STACK,
      ...base,
      showPageNumbers: false,
      showFooter: true,
      showHeader: false,
      hyphenate: false,
      footerConfigJson: serializeFooterConfig({ folioStyle: 'plain', position: 'center', ornament: 'laurel' }),
      pageBackgroundJson: serializePageBackground({
        kind: 'grid', color: '#F5F0E6', assetId: null, opacity: 1, skipFullPage: true,
      }),
      stylesJson: buildStyles(base, {
        TITLE: { fontSize: 28, textTransform: 'uppercase', letterSpacing: 0.03, lineHeight: 1.05, maxWidth: 92, color: '#2B2118', marginTop: 4, marginBottom: 6 },
        HEADING_3: { fontSize: 10, textAlign: 'center', textTransform: 'uppercase', letterSpacing: 0.22, fontWeight: 500, marginTop: 4, marginBottom: 2 },
        HEADING_4: { fontSize: 10, fontWeight: 700, letterSpacing: 0.02, marginTop: 2, marginBottom: 8 },
        PARAGRAPH: { textAlign: 'justify' },
        CENTERED_PHRASE: { fontSize: 9.5, marginTop: 6, marginBottom: 6, maxWidth: 90 },
        BADGE: { fontSize: 10.5, marginTop: 0, marginBottom: 16 },
        VERSE_REFERENCE: { fontSize: 11 },
      }),
    };
  },
  scaffold: (ctx) => {
    const day = (ref: string, texts: string[], prayer: string[]): TemplateSection => ({
      sectionType: 'CHAPTER', title: `Día — ${ref}`, includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'BADGE', contentText: 'Día {n}', contentJson: serializeBadgeContent(DEFAULT_BADGE_CONTENT) },
        ...texts.map(t => p(t)),
        {
          blockType: 'VERSE',
          contentText: '',
          contentJson: serializeVerseContent({ reference: ref, frame: 'ornament' }),
          metadataJson: anchored(),
        },
        { blockType: 'HEADING_4', contentText: 'Oración' },
        ...prayer.map(t => p(t)),
        { blockType: 'CENTERED_PHRASE', contentText: 'Amén.' },
      ],
    });
    return [
      {
        sectionType: 'COVER', title: 'Portada', includeInToc: false, startOnRightPage: false,
        blocks: [
          emptyImage({ altText: 'Ilustración de portada' }),
          { blockType: 'HEADING_3', contentText: 'Devocional', metadataJson: align('center') },
          { blockType: 'HEADING_1', contentText: ctx.title },
          { blockType: 'CENTERED_PHRASE', contentText: (ctx.author || 'Nombre del autor').toUpperCase() },
          {
            blockType: 'CENTERED_PHRASE',
            contentText: (ctx.subtitle || 'Un subtítulo que invite a leer').toUpperCase(),
            metadataJson: anchored(),
          },
        ],
      },
      {
        sectionType: 'RIGHTS', title: 'Créditos', includeInToc: false, startOnRightPage: false,
        blocks: [
          p(`© ${ctx.year} ${ctx.author || 'Autor'}.`, 'rights'),
          p('Todos los derechos reservados. Ninguna parte de este libro puede ser reproducida, almacenada o transmitida sin permiso previo y por escrito del autor.', 'rights'),
          p(`Primera edición digital: ${ctx.year}.`, 'rights'),
        ],
      },
      {
        sectionType: 'DEDICATION', title: 'Dedicatoria', includeInToc: false, startOnRightPage: false,
        blocks: [
          { blockType: 'HEADING_4', contentText: 'Dedicatoria' },
          p('A ti, que buscas a Dios incluso sin darte cuenta.'),
        ],
      },
      day('Mateo 4,19', [
        'Cuando Dios llama, no siempre lo hace en un templo. A veces lo hace en tu cansancio, en tu rutina, en tu orilla.',
        'Sustituye estos párrafos por la reflexión del día. La referencia bíblica queda siempre al pie de la página y la oración empieza en la página siguiente.',
      ], [
        'Señor Jesús, hoy te busco en mi orilla. Dame oídos para reconocerte y valentía para dar el paso.',
      ]),
      day('Lucas 2,19', [
        'Duplica la sección de un día (menú de la sección → Duplicar) para crear el siguiente. La etiqueta «Día {n}» se numera sola.',
      ], [
        'Señor, enséñame a guardar tus palabras en el corazón.',
      ]),
      {
        sectionType: 'SPECIAL', title: 'Otros libros', includeInToc: false, startOnRightPage: false,
        blocks: [
          p('Si este devocional te acompañó, continúa el camino con nuestros otros títulos.'),
          emptyImage({ widthPercent: 75 }),
          { blockType: 'CENTERED_PHRASE', contentText: 'Disponibles en tu librería digital favorita.' },
        ],
      },
      {
        sectionType: 'BACK_COVER', title: 'Contraportada', includeInToc: false, startOnRightPage: false,
        blocks: [
          emptyImage({ altText: 'Ilustración de contraportada' }),
          { blockType: 'CENTERED_PHRASE', contentText: `© ${ctx.year} ${ctx.author || ''}`.trim(), metadataJson: anchored() },
        ],
      },
    ];
  },
};

// ─── Novela (solo texto) ─────────────────────────────────────────────────────

const NOVEL_SERIF = "'EB Garamond', Garamond, 'Times New Roman', serif";
const NOVEL_INK = '#1D1B19';

interface NovelFormatSpec extends TemplateFormat {
  preset: PageSizePresetId;
  widthMm: number;
  heightMm: number;
  margins: { top: number; bottom: number; inside: number; outside: number };
  body: number;
}

export const NOVEL_FORMATS: NovelFormatSpec[] = [
  { id: '5.5x8.5', label: '5,5 × 8,5 in (140 × 216 mm) — el más común', preset: 'CUSTOM', widthMm: 139.7, heightMm: 215.9, margins: { top: 16, bottom: 18, inside: 18, outside: 14 }, body: 11 },
  { id: '5x8', label: '5 × 8 in (127 × 203 mm) — bolsillo', preset: 'CUSTOM', widthMm: 127, heightMm: 203.2, margins: { top: 15, bottom: 17, inside: 17, outside: 13 }, body: 10.5 },
  { id: '6x9', label: '6 × 9 in (152 × 229 mm)', preset: 'TRADE_6X9', widthMm: 152.4, heightMm: 228.6, margins: { top: 18, bottom: 20, inside: 19, outside: 15 }, body: 11.5 },
  { id: 'a5', label: 'A5 (148 × 210 mm)', preset: 'A5', widthMm: 148, heightMm: 210, margins: { top: 16, bottom: 18, inside: 18, outside: 14 }, body: 11 },
];

export const NOVEL_FONTS = [
  'eb-garamond-latin-400-normal.woff', 'eb-garamond-latin-400-italic.woff',
  'eb-garamond-latin-600-normal.woff', 'eb-garamond-latin-600-italic.woff',
  'eb-garamond-latin-700-normal.woff',
];

/** Ajustes de maqueta de la novela para una familia de formato. */
export function novelLayout(formatId?: string): UpdateLayoutSettingsInput {
  const f = NOVEL_FORMATS.find(x => x.id === formatId) ?? NOVEL_FORMATS[0]!;
  const k = f.body / 11;
  const pt = (v: number) => Math.round(v * k * 10) / 10;
  // Apertura de capítulo: el título baja a un cuarto largo de la caja de texto.
  const textHeightPt = (f.heightMm - f.margins.top - f.margins.bottom) * (72 / 25.4);
  const sink = Math.round(textHeightPt * 0.26);
  const base = { bodyFontSize: f.body, bodyLineHeight: 1.4, paragraphSpacing: 0 };
  return {
    pageSizePreset: f.preset,
    pageUnit: 'mm',
    pageWidth: f.widthMm,
    pageHeight: f.heightMm,
    marginTop: f.margins.top,
    marginBottom: f.margins.bottom,
    marginInside: f.margins.inside,
    marginOutside: f.margins.outside,
    facingPages: true,
    bleedMm: 0,
    bodyFontFamily: NOVEL_SERIF,
    headingFontFamily: NOVEL_SERIF,
    ...base,
    firstLineIndent: Math.round(f.body * 0.42 * 10) / 10, // ≈ 1,2 em
    typographyConfigJson: serializeTypographyConfig({ indentFirstParagraph: false, chapterOpening: 'small-caps', smallCapsWords: 4 }),
    showPageNumbers: true,
    frontmatterNumberingStyle: 'none',
    showFooter: true,
    showHeader: true,
    hyphenate: true,
    footerConfigJson: serializeFooterConfig({ folioStyle: 'plain', position: 'center', ornament: 'none' }),
    headerConfigJson: serializeHeaderConfig({ content: 'alternate', position: 'center', uppercase: true, hideOnFirstPage: true }),
    tocConfigJson: serializeTocConfig({ showTitle: true, titleText: 'Índice', showDotLeaders: false, headings: 'none', labelColumn: false }),
    componentsConfigJson: serializeComponentsConfig({
      ...DEFAULT_COMPONENTS_CONFIG,
      headings: { chapterStyle: 'split', labelColor: '#6B635A', ruleColor: '#6B635A', rule: false },
    }),
    pageBackgroundJson: null,
    stylesJson: buildStyles(base, {
      TITLE: { fontSize: pt(28), fontWeight: 400, lineHeight: 1.1, textAlign: 'center', letterSpacing: 0.02, color: NOVEL_INK, marginTop: pt(40), marginBottom: pt(10) },
      // Título 1 = apertura de capítulo: centrado y bajado; «Capítulo 3 — Nombre» se parte
      // en etiqueta pequeña + nombre (sin filete).
      HEADING_1: { fontSize: pt(19), fontWeight: 400, lineHeight: 1.2, textAlign: 'center', color: NOVEL_INK, marginTop: sink, marginBottom: pt(30) },
      HEADING_2: { fontSize: pt(13), fontWeight: 400, lineHeight: 1.25, textAlign: 'center', textTransform: 'none', color: NOVEL_INK, marginTop: pt(18), marginBottom: pt(10) },
      HEADING_3: { fontSize: pt(11), fontWeight: 600, lineHeight: 1.3, textAlign: 'left', color: NOVEL_INK, marginTop: pt(12), marginBottom: pt(4) },
      HEADING_4: { fontSize: pt(9), fontWeight: 400, lineHeight: 1.3, textAlign: 'center', textTransform: 'uppercase', letterSpacing: 0.2, color: '#6B635A', marginTop: pt(10), marginBottom: pt(6) },
      PARAGRAPH: { fontSize: f.body, lineHeight: 1.4, textAlign: 'justify', marginTop: 0, marginBottom: 0, color: NOVEL_INK },
      QUOTE: { fontSize: pt(10.5), lineHeight: 1.4, textAlign: 'justify', marginTop: pt(8), marginBottom: pt(8), color: NOVEL_INK },
      CENTERED_PHRASE: { fontSize: f.body, lineHeight: 1.4, marginTop: pt(6), marginBottom: pt(6), color: NOVEL_INK },
      LIST: { fontSize: f.body, lineHeight: 1.4, marginTop: pt(4), marginBottom: pt(4), color: NOVEL_INK },
      TOC_ENTRY: { fontSize: f.body, lineHeight: 1.6, color: NOVEL_INK },
    }),
  };
}

const NOVEL_TEXT = [
  'Sustituye este texto por el primer capítulo. Las primeras palabras de cada capítulo van en versalitas y el párrafo empieza sin sangría; los siguientes llevan sangría y van seguidos, sin espacio entre ellos, como en una novela impresa.',
  '—¿Y los diálogos? —preguntó ella.',
  '—Con raya, como siempre —respondió él—. La sangría y la guionización se encargan del resto.',
  'Puedes pegar el texto, importar un Markdown (cada # abre un capítulo) o escribir aquí. Para un cambio de escena, inserta un Separador: aparece el ornamento y el párrafo siguiente vuelve a empezar sin sangría.',
];

const NOVEL: BookTemplate = {
  id: 'novel',
  label: 'Novela',
  description: 'Solo texto, para EPUB y PDF. EB Garamond, sangría sin espacio entre párrafos, apertura de capítulo baja con versalitas, separador de escena y cabecera libro/capítulo. En 5,5×8,5, 5×8, 6×9 in o A5.',
  formats: NOVEL_FORMATS.map(f => ({ id: f.id, label: f.label })),
  fonts: NOVEL_FONTS,
  layout: (opts) => novelLayout(opts?.format),
  scaffold: (ctx) => [
    {
      sectionType: 'TITLE_PAGE', title: 'Portadilla', includeInToc: false, startOnRightPage: true,
      blocks: [{
        blockType: 'TITLE_PAGE',
        contentJson: serializeTitlePageContent({
          seriesLabel: '', title: ctx.title, subtitle: ctx.subtitle,
          authorLine: ctx.author, publisherInfo: '', textAlign: 'center',
        }),
      }],
    },
    {
      sectionType: 'RIGHTS', title: 'Créditos', includeInToc: false, startOnRightPage: false,
      blocks: [
        { ...p(`© ${ctx.year} ${ctx.author || 'Autor'}. Todos los derechos reservados.`, 'rights'), metadataJson: anchored() },
        { ...p('Ninguna parte de este libro puede reproducirse sin permiso escrito del autor.', 'rights'), metadataJson: anchored() },
        { ...p(`Primera edición: ${ctx.year}.`, 'rights'), metadataJson: anchored() },
      ],
    },
    {
      sectionType: 'DEDICATION', title: 'Dedicatoria', includeInToc: false, startOnRightPage: true,
      blocks: [p('*Para quien empiece a leer.*', 'dedication')],
    },
    { sectionType: 'TOC', title: 'Índice', includeInToc: false, startOnRightPage: true, blocks: [] },
    ...[1, 2].map((n): TemplateSection => ({
      sectionType: 'CHAPTER', title: `Capítulo ${n} — Título del capítulo`, includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'HEADING_1', contentText: `Capítulo ${n} — Título del capítulo` },
        ...NOVEL_TEXT.slice(0, 3).map(t => p(t)),
        { blockType: 'SEPARATOR', contentJson: serializeSeparatorContent({ ornament: 'asterism' }) },
        p(NOVEL_TEXT[3]!),
        p(NOVEL_TEXT[0]!),
      ],
    })),
    {
      sectionType: 'AUTHOR_NOTE', title: 'Sobre el autor', includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'HEADING_1', contentText: 'Sobre el autor' },
        p(`${ctx.author || 'Nombre del autor'} escribe…`),
      ],
    },
  ],
};

// ─── Libro técnico ───────────────────────────────────────────────────────────

const TECH_SERIF = "'Source Serif 4', Georgia, 'Times New Roman', serif";
const TECH_SANS = "'Inter', 'Helvetica Neue', Arial, sans-serif";
const TECH_MONO = "'JetBrains Mono', Menlo, Consolas, monospace";
const TECH_INK = '#1E2933';
const TECH_INDIGO = '#1F3A5F';
const TECH_PETROL = '#2E5E7E';

interface TechFormatSpec extends TemplateFormat {
  preset: PageSizePresetId;
  widthMm: number;
  heightMm: number;
  margins: { top: number; bottom: number; inside: number; outside: number };
  facingPages: boolean;
  /** Cuerpo del texto (pt); el resto de cuerpos se escala en proporción a 10,3 pt. */
  body: number;
}

export const TECHNICAL_FORMATS: TechFormatSpec[] = [
  {
    id: '7x10', label: '7 × 10 in (178 × 254 mm)', preset: 'CUSTOM',
    widthMm: 178, heightMm: 254, margins: { top: 21, bottom: 20, inside: 18, outside: 18 }, facingPages: false, body: 10.3,
  },
  {
    id: '6x9', label: '6 × 9 in (152,4 × 228,6 mm) — tapa blanda', preset: 'TRADE_6X9',
    widthMm: 152.4, heightMm: 228.6, margins: { top: 18, bottom: 18, inside: 19, outside: 15 }, facingPages: true, body: 9.8,
  },
  {
    id: 'a5', label: 'A5 (148 × 210 mm)', preset: 'A5',
    widthMm: 148, heightMm: 210, margins: { top: 17, bottom: 17, inside: 18, outside: 14 }, facingPages: true, body: 9.5,
  },
];

export const TECHNICAL_FONTS = [
  'source-serif-4-latin-400-normal.woff', 'source-serif-4-latin-400-italic.woff',
  'source-serif-4-latin-600-normal.woff', 'source-serif-4-latin-600-italic.woff',
  'source-serif-4-latin-700-normal.woff', 'source-serif-4-latin-700-italic.woff',
  'inter-latin-400-normal.woff', 'inter-latin-400-italic.woff',
  'inter-latin-600-normal.woff', 'inter-latin-700-normal.woff',
  'jetbrains-mono-latin-400-normal.woff', 'jetbrains-mono-latin-400-italic.woff',
  'jetbrains-mono-latin-700-normal.woff',
];

/** Ajustes de maqueta del libro técnico para una familia de formato. */
export function technicalLayout(formatId?: string): UpdateLayoutSettingsInput {
  const f = TECHNICAL_FORMATS.find(x => x.id === formatId) ?? TECHNICAL_FORMATS[0]!;
  const k = f.body / 10.3;
  const pt = (v: number) => Math.round(v * k * 10) / 10;
  const base = { bodyFontSize: f.body, bodyLineHeight: 1.5, paragraphSpacing: pt(6) };
  return {
    pageSizePreset: f.preset,
    pageUnit: 'mm',
    pageWidth: f.widthMm,
    pageHeight: f.heightMm,
    marginTop: f.margins.top,
    marginBottom: f.margins.bottom,
    marginInside: f.margins.inside,
    marginOutside: f.margins.outside,
    facingPages: f.facingPages,
    bleedMm: 0,
    bodyFontFamily: TECH_SERIF,
    headingFontFamily: TECH_SANS,
    ...base,
    firstLineIndent: 0,
    showPageNumbers: true,
    frontmatterNumberingStyle: 'roman-lower',
    showFooter: true,
    showHeader: true,
    hyphenate: true,
    footerConfigJson: serializeFooterConfig({ folioStyle: 'plain', position: 'center', ornament: 'none' }),
    headerConfigJson: serializeHeaderConfig({ content: 'label-title', position: 'center', uppercase: true, hideOnFirstPage: true }),
    tocConfigJson: serializeTocConfig({ showTitle: true, titleText: 'Índice', showDotLeaders: true, headings: 'all', labelColumn: true }),
    codeConfigJson: serializeCodeConfig({ ...DEFAULT_CODE_CONFIG, theme: 'dark', accent: '#C8642A', fitColumns: 80, keepTogetherLines: 24 }),
    componentsConfigJson: serializeComponentsConfig({
      ...DEFAULT_COMPONENTS_CONFIG,
      callouts: {
        ...DEFAULT_COMPONENTS_CONFIG.callouts,
        produccion: { ...DEFAULT_COMPONENTS_CONFIG.callouts.produccion!, label: 'EN LA PLANTA' },
      },
      headings: { chapterStyle: 'split', labelColor: '#C8642A', ruleColor: '#C8642A', rule: true },
      figures: { numbering: 'chapter', label: 'Figura', captionStyle: 'bar', accent: '#C8642A' },
    }),
    pageBackgroundJson: null,
    stylesJson: buildStyles(base, {
      // TITLE: el título de la portada (Título 1 en una sección Portada).
      TITLE: { fontSize: pt(40), fontWeight: 700, lineHeight: 1.02, color: null, textAlign: 'left', letterSpacing: -0.01, marginTop: 0, marginBottom: pt(12), fontFamily: TECH_SANS },
      HEADING_1: { fontSize: pt(23), fontWeight: 700, lineHeight: 1.15, color: TECH_INDIGO, textAlign: 'left', marginTop: pt(30), marginBottom: pt(14), fontFamily: TECH_SANS },
      HEADING_2: { fontSize: pt(13.2), fontWeight: 700, lineHeight: 1.22, color: TECH_INDIGO, textAlign: 'left', marginTop: pt(16), marginBottom: pt(6), fontFamily: TECH_SANS },
      HEADING_3: { fontSize: pt(11), fontWeight: 700, lineHeight: 1.22, color: TECH_PETROL, textAlign: 'left', marginTop: pt(12), marginBottom: pt(4), fontFamily: TECH_SANS },
      HEADING_4: { fontSize: pt(10), fontWeight: 700, lineHeight: 1.22, color: TECH_INK, textAlign: 'left', marginTop: pt(10), marginBottom: pt(3), fontFamily: TECH_SANS },
      PARAGRAPH: { fontSize: f.body, lineHeight: 1.5, textAlign: 'justify', marginBottom: pt(6), color: TECH_INK },
      LIST: { fontSize: f.body, lineHeight: 1.5, textAlign: 'justify', marginTop: pt(2), marginBottom: pt(8), color: TECH_INK },
      CODE: { fontSize: pt(7.9), lineHeight: 1.42, marginTop: pt(5), marginBottom: pt(7), fontFamily: TECH_MONO },
      CALLOUT: { fontSize: pt(9.6), lineHeight: 1.45, marginTop: pt(9), marginBottom: pt(11), color: TECH_INK },
      TABLE: { fontSize: pt(8.7), lineHeight: 1.35, marginTop: pt(8), marginBottom: pt(11), color: TECH_INK },
      QUOTE: { fontSize: f.body, lineHeight: 1.5, textAlign: 'left', marginTop: pt(8), marginBottom: pt(8), color: '#34414D' },
      CENTERED_PHRASE: { fontSize: pt(11), lineHeight: 1.4, marginTop: pt(4), marginBottom: pt(4) },
      TOC_ENTRY: { fontSize: pt(9.6), lineHeight: 1.45, color: TECH_INK },
      BADGE: { fontSize: pt(7.6), marginTop: 0, marginBottom: pt(14), color: TECH_PETROL, fontFamily: TECH_SANS, textAlign: 'left' },
    }),
  };
}

/** Píldora de nivel del libro técnico (petróleo claro). */
export const TECHNICAL_BADGE_JSON = JSON.stringify({ shape: 'pill', fill: '#EEF3F8', stroke: '#C9D7E4' });

const TECH_LOREM = {
  intro: 'Sustituye este texto por el tuyo. El formato en línea funciona dentro de cualquier párrafo: **negrita**, *cursiva* y `código en línea`.',
  code: "CREATE OR REPLACE FUNCTION saludo(nombre text)\nRETURNS text\nLANGUAGE sql\nIMMUTABLE\nAS $$\n  SELECT 'Hola, ' || nombre;\n$$;",
  output: " saludo\n--------------\n Hola, mundo\n(1 fila)",
};

const callout = (kind: string, body: string): TemplateBlock => ({
  blockType: 'CALLOUT', contentText: body, contentJson: serializeCalloutContent({ kind, label: '' }),
});

const TECHNICAL: BookTemplate = {
  id: 'technical',
  label: 'Libro técnico',
  description: 'Diseño de «PostgreSQL Functions»: código resaltado, cajas, tablas, Partes, índice de dos niveles y cabecera «etiqueta | título». En 7 × 10 in, 6 × 9 in o A5; incluye Source Serif 4, Inter y JetBrains Mono.',
  formats: TECHNICAL_FORMATS.map(f => ({ id: f.id, label: f.label })),
  fonts: TECHNICAL_FONTS,
  layout: (opts) => technicalLayout(opts?.format),
  scaffold: (ctx) => [
    {
      sectionType: 'COVER', title: 'Portada', includeInToc: false, startOnRightPage: false,
      settingsJson: LIGHT_TEXT,
      blocks: [
        emptyImage({ altText: 'Ilustración de portada' }),
        { blockType: 'HEADING_4', contentText: 'Guía profesional' },
        { blockType: 'HEADING_1', contentText: ctx.title },
        ...(ctx.subtitle ? [p(ctx.subtitle)] : []),
        { blockType: 'HEADING_3', contentText: ctx.author || 'Nombre del autor', metadataJson: anchored() },
      ],
    },
    {
      sectionType: 'RIGHTS', title: 'Legal', includeInToc: false, startOnRightPage: false,
      blocks: [
        { ...p(`**${ctx.title}**${ctx.subtitle ? `  \n${ctx.subtitle}` : ''}`, 'rights'), metadataJson: anchored() },
        { ...p(`© ${ctx.year} ${ctx.author || 'Autor'}. Todos los derechos reservados.`, 'rights'), metadataJson: anchored() },
        { ...p(`Primera edición: ${ctx.year}.`, 'rights'), metadataJson: anchored() },
      ],
    },
    { sectionType: 'TOC', title: 'Índice', includeInToc: false, startOnRightPage: false, blocks: [] },
    {
      sectionType: 'PREFACE', title: 'Cómo leer este libro', includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'HEADING_1', contentText: 'Cómo leer este libro' },
        p(TECH_LOREM.intro),
      ],
    },
    {
      sectionType: 'PART', title: 'Parte I — Fundamentos', includeInToc: true, startOnRightPage: true,
      settingsJson: mergeSectionStructure(null, { label: '', subtitle: 'Lo que necesitas antes de empezar.', h2StartsPage: false, tocHeadings: true }),
      blocks: [],
    },
    {
      sectionType: 'CHAPTER', title: 'Capítulo 1 — Primeros pasos', includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'HEADING_1', contentText: 'Capítulo 1 — Primeros pasos' },
        { blockType: 'BADGE', contentText: 'Nivel: Básico · Tiempo estimado: 30 min', contentJson: TECHNICAL_BADGE_JSON },
        callout('proposito', '- Qué vas a aprender.\n- Qué vas a poder hacer al terminar.'),
        { blockType: 'HEADING_2', contentText: '1.1 Una primera función' },
        p(TECH_LOREM.intro),
        { blockType: 'CODE', contentText: TECH_LOREM.code, contentJson: serializeCodeContent({ language: 'sql', variant: 'code' }) },
        { blockType: 'CODE', contentText: TECH_LOREM.output, contentJson: serializeCodeContent({ language: 'text', variant: 'output' }) },
        callout('nota', 'Una caja de nota. Cambia el tipo en el inspector: cuidado, regla, en la planta, IA…'),
        { blockType: 'TABLE', contentText: '| Volatilidad | Cuándo usarla |\n| --- | --- |\n| `IMMUTABLE` | Mismo resultado siempre |\n| `STABLE` | Igual dentro de una consulta |\n| `VOLATILE` | Puede cambiar en cada llamada |' },
        { blockType: 'LIST', contentText: '- [ ] Revisa el plan con `EXPLAIN`\n- [ ] Mide antes de optimizar' },
        callout('resumen', '- Una función es un contrato.\n- Mide antes de opinar.'),
      ],
    },
    {
      sectionType: 'APPENDIX', title: 'Anexo A — Solucionario', includeInToc: true, startOnRightPage: false,
      settingsJson: mergeSectionStructure(null, { label: '', subtitle: '', h2StartsPage: true, tocHeadings: true }),
      blocks: [
        { blockType: 'HEADING_1', contentText: 'Anexo A — Solucionario' },
        { blockType: 'HEADING_2', contentText: 'Reto 1 — Tu primera función' },
        p('Cada Título 2 de esta sección empieza en página nueva.'),
      ],
    },
    {
      sectionType: 'AUTHOR_NOTE', title: 'Sobre el autor', includeInToc: true, startOnRightPage: false,
      blocks: [
        { blockType: 'HEADING_1', contentText: 'Sobre el autor' },
        p(`**${ctx.author || 'Nombre del autor'}**`),
        p('Unas líneas sobre quién escribe este libro y por qué.'),
      ],
    },
  ],
};

export const BOOK_TEMPLATES: BookTemplate[] = [BLANK, NOVEL, ILLUSTRATED_NOVEL, DEVOTIONAL, TECHNICAL];

export function getBookTemplate(id: BookTemplateId): BookTemplate {
  return BOOK_TEMPLATES.find(t => t.id === id) ?? BLANK;
}
