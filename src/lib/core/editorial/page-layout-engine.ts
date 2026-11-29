/**
 * PARTE 9 — Motor de paginación v1 (preview editorial).
 * PARTE 13 — Unidades de cuerpo derivadas de geometría física (márgenes + tamaño de hoja).
 *
 * Entrada: snapshot libro + secciones + bloques.
 * Salida: secuencia de `RenderedPage` con colocaciones y metadatos.
 *
 * Alturas en **unidades internas** escaladas desde el trim size; la UI refleja mm vía preview.
 * Sin DOM ni medición real: heurísticas estables para v1.
 */

import type { DocumentBlock } from '$lib/core/domain/block';
import type { DocumentSection, SectionType } from '$lib/core/domain/section';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';
import { parseImageBlockContent } from './image-block-content';
import { parseChapterOpeningContent } from './chapter-opening-content';
import { hyphenateBlock } from './hyphenation';
import { isBlockAnchoredBottomInSection } from './block-placement';
import { applyBadgeNumbering, compositeBlockHtml } from './composite-blocks';
import type {
  AssetDimensions,
  BookLayoutSnapshot,
  PaginatedBookResult,
  PlacedBlock,
  PlacedImageBox,
  RenderedPage,
} from './page-layout-model';
import {
  IMAGE_BLOCK_MARGIN_PT,
  IMAGE_CAPTION_FONT_PT,
  IMAGE_CAPTION_GAP_PT,
  IMAGE_CAPTION_LINE_HEIGHT,
} from './block-render-css';
import { parseSeparatorContent, separatorBlockHeightPx } from './separator-content';
import { pageSpreadSide } from './page-layout-model';
import { buildEditorialFrames } from './editorial-page-numbering';
import {
  resolveBookStyles,
  resolveBookStyleRoleForBlock,
  resolveEffectiveBookStyleForBlock,
  type BookStyleDefinition,
  type BookStyleMap,
} from './book-styles';
import {
  blockContainsTocMarker,
  buildTocEntries,
  resolveTocConfig,
} from './toc-generation';
import type { TocConfig, TocEntry } from './toc-model';
import { tocChunkHtml, tocRowGapPx, tocRowHtml, tocRowKind, TOC_TITLE_GAP_PX } from './toc-html';
import { parseListMarkdown, type ListItem } from './list-model';
import { listItemAloneHtml, listItemGapPx, listMarginsPx } from './list-html';
import { hasInlineMarkup, inlinePlainText, sliceInline } from './inline-markdown';
import { computeLayoutEngineMetrics, getEngineContentBoxMm } from './document-layout-metrics';
import { fittedCodeFontPt, parseCodeConfig, parseCodeContent, type CodeConfig } from './code-content';
import { codeBlockHtml, codeLineCount, codeLinesHtml, codeTextWidthMm, codeVariantMetrics } from './code-html';
import { calloutStyleFor, parseComponentsConfig, type ComponentsConfig } from './components-config';
import { calloutHtml, calloutPartGapPx, parseCalloutBody, parseCalloutContent } from './callout-html';
import { parseTableContent, parseTableMarkdown, tableHtml } from './table-html';
import { applyFigureNumbering } from './figure-numbering';
import { imageCaptionCss } from './block-render-css';
import { parseSectionStructure, sectionLabelParts, splitLabeledTitle, splitTitleParts } from './section-structure';
import { splitChapterTitleHtml, type PartPageData } from './part-html';
import { paragraphTreatments, type ParagraphTreatment } from './paragraph-typography';
import { parseTypographyConfig } from './typography-config';
import type { LayoutEngineMetrics } from './page-layout-model';

/** Referencia histórica del motor v1 (A5 por defecto); el render real usa `engineMetrics`. */
export const PAGE_BODY_HEIGHT_UNITS = 540;
export const PAGE_BODY_WIDTH_UNITS  = 396;

const GAP_AFTER_BLOCK = 10;
const PARAGRAPH_LINE_UNITS = 20;
const QUOTE_LINE_UNITS = 20;
const PARAGRAPH_TOP_UNITS = 16;
const PARAGRAPH_CONTINUATION_TOP_UNITS = 8;
const QUOTE_TOP_UNITS = 20;
const MIN_PARAGRAPH_LINES_PER_FRAGMENT = 2;
/** Huérfana: nunca dejar una sola línea de párrafo al pie de página. */
const MIN_PARAGRAPH_LINES_AT_PAGE_BOTTOM = 2;
const MIN_PARAGRAPH_LINES_AT_PAGE_TOP = 2;
const KEEP_TOGETHER_MAX_PARAGRAPH_LINES = 4;
const HEADING_KEEP_WITH_NEXT_LINES = 3;
const SHORT_SPECIAL_BLOCK_MAX_UNITS = 220;
const SPECIAL_BLOCK_MIN_BOTTOM_BREATHING_ROOM = 44;
/** Solo holgura por redondeo medición/unidades; no inflar el presupuesto vertical (evita texto sobre el pie). */
const PARAGRAPH_FIT_TOLERANCE_UNITS = 0;
const TOC_ENTRY_UNITS = 26;
const TOC_TITLE_UNITS = 52;
const TOC_EMPTY_UNITS = 28;
const TEXT_LINE_UNITS_PER_PT =
  PARAGRAPH_LINE_UNITS / (DEFAULT_LAYOUT_SETTINGS.bodyFontSize * DEFAULT_LAYOUT_SETTINGS.bodyLineHeight);
const SPACING_UNITS_PER_PT = GAP_AFTER_BLOCK / Math.max(1, DEFAULT_LAYOUT_SETTINGS.paragraphSpacing);

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export interface MeasuredTextBlock {
  totalUnits: number;
  lineCount: number;
}

export interface MeasuredParagraphSplit {
  first: string;
  rest: string;
  measuredUnits: number;
  fragmentLineCount: number;
  widowOrphanAdjusted: boolean;
}

export interface LayoutTextMeasurementAdapter {
  measureTextBlock(input: {
    blockType: DocumentBlock['blockType'];
    text: string;
    style: BookStyleDefinition;
    continuedFromPreviousPage?: boolean;
    continuesOnNextPage?: boolean;
  }): MeasuredTextBlock;
  splitParagraph(input: {
    text: string;
    style: BookStyleDefinition;
    availableUnits: number;
    continuedFromPreviousPage: boolean;
    minLinesAtPageBottom: number;
    minLinesAtPageTop: number;
  }): MeasuredParagraphSplit | null;
  /** Alto (unidades) de un pie de imagen con el CSS compartido. Opcional. */
  /** Alto de un pie de imagen; `css` = imageCaptionCss(variante) (por defecto, centrado). */
  measureCaption?(text: string, css?: string): number;
  /** Alto (unidades) de un bloque compuesto (composite-blocks.ts) dentro de flow-root. Opcional. */
  measureHtml?(html: string): number;
  /**
   * Alto total de un HTML y alto de cada elemento que cumple `selector` (renglones de
   * un bloque de código). Mismo envoltorio flow-root que measureHtml.
   */
  measureHtmlParts?(html: string, selector: string): { total: number; parts: number[] };
}

const MM_PER_PT = 25.4 / 72;
/** Proporción alto/ancho supuesta si el asset no tiene dimensiones (4:3). */
const DEFAULT_IMAGE_ASPECT = 0.75;
/** Alto del marcador de imagen sin asset (mm). */
const IMAGE_PLACEHOLDER_HEIGHT_MM = 30;
/**
 * Si una imagen no cabe en el hueco restante pero cabría reducida a ≥ este factor de
 * su alto previsto, se reduce en lugar de saltar de página (evita páginas medio vacías).
 */
const IMAGE_MIN_SHRINK_TO_FIT = 0.8;

export interface BuildPaginatedLayoutOptions {
  engineMetrics?: LayoutEngineMetrics;
  textMeasurement?: LayoutTextMeasurementAdapter | null;
}

function wrapTextToLines(text: string, charsPerLine: number): string[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.trim()) return [''];

  const rawLines = normalized.split('\n');
  const out: string[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }

    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (candidate.length <= charsPerLine || current === '') {
        current = candidate;
      } else {
        out.push(current);
        current = word;
      }
    }
    out.push(current);
  }

  return out.length > 0 ? out : [''];
}

function estimateLines(text: string, charsPerLine: number): number {
  return wrapTextToLines(text, charsPerLine).length;
}

function charsPerLineForStyle(
  baseCharsPerLine: number,
  style: BookStyleDefinition,
  paragraphStyle: BookStyleDefinition,
): number {
  const scaled = Math.round(baseCharsPerLine * (paragraphStyle.fontSize / Math.max(8, style.fontSize)));
  return clamp(scaled, 12, 120);
}

function lineUnitsForStyle(style: BookStyleDefinition): number {
  return Math.max(14, Math.round(style.fontSize * style.lineHeight * TEXT_LINE_UNITS_PER_PT));
}

function spacingUnits(pt: number): number {
  return Math.max(0, Math.round(pt * SPACING_UNITS_PER_PT));
}

function topUnitsForStyle(style: BookStyleDefinition, continuationUnits: number, continued: boolean): number {
  if (continued) return continuationUnits;
  return Math.max(continuationUnits, spacingUnits(style.marginTop));
}

function totalLinesForText(text: string, charsPerLine: number): number {
  return wrapTextToLines(text, charsPerLine).length;
}

function estimateTextBlockUnits(
  text: string,
  style: BookStyleDefinition,
  charsPerLine: number,
): number {
  const lines = totalLinesForText(text, charsPerLine);
  return spacingUnits(style.marginTop)
    + (lines * lineUnitsForStyle(style))
    + spacingUnits(style.marginBottom);
}

function estimateParagraphFragmentUnits(
  lineCount: number,
  continuedFromPreviousPage: boolean,
  style?: BookStyleDefinition,
  continuesOnNextPage = false,
): number {
  if (!style) {
    return (continuedFromPreviousPage ? PARAGRAPH_CONTINUATION_TOP_UNITS : PARAGRAPH_TOP_UNITS)
      + (lineCount * PARAGRAPH_LINE_UNITS);
  }
  return topUnitsForStyle(style, PARAGRAPH_CONTINUATION_TOP_UNITS, continuedFromPreviousPage)
    + (lineCount * lineUnitsForStyle(style))
    + (continuesOnNextPage ? 0 : spacingUnits(style.marginBottom));
}

function estimateQuoteFragmentUnits(
  lineCount: number,
  style?: BookStyleDefinition,
  continuedFromPreviousPage = false,
  continuesOnNextPage = false,
): number {
  if (!style) {
    return QUOTE_TOP_UNITS + (lineCount * QUOTE_LINE_UNITS);
  }
  return topUnitsForStyle(style, QUOTE_TOP_UNITS, continuedFromPreviousPage)
    + (lineCount * lineUnitsForStyle(style))
    + (continuesOnNextPage ? 0 : spacingUnits(style.marginBottom));
}

function maxParagraphLinesForUnits(
  maxUnits: number,
  continuedFromPreviousPage: boolean,
  style?: BookStyleDefinition,
): number {
  if (!style) {
    const topUnits = continuedFromPreviousPage ? PARAGRAPH_CONTINUATION_TOP_UNITS : PARAGRAPH_TOP_UNITS;
    return Math.max(0, Math.floor((maxUnits - topUnits) / PARAGRAPH_LINE_UNITS));
  }
  const topUnits = topUnitsForStyle(style, PARAGRAPH_CONTINUATION_TOP_UNITS, continuedFromPreviousPage);
  return Math.max(0, Math.floor((maxUnits - topUnits) / Math.max(1, lineUnitsForStyle(style))));
}


function estimateTocUnits(entryCount: number, includeTitle: boolean, bookStyles?: BookStyleMap): number {
  const titleUnits = includeTitle
    ? bookStyles
      ? estimateTextBlockUnits('Índice', bookStyles.HEADING_1, charsPerLineForStyle(36, bookStyles.HEADING_1, bookStyles.PARAGRAPH))
      : TOC_TITLE_UNITS
    : 0;
  const perEntryUnits = bookStyles
    ? Math.max(18, estimateTextBlockUnits('Entrada de índice', bookStyles.TOC_ENTRY, charsPerLineForStyle(50, bookStyles.TOC_ENTRY, bookStyles.PARAGRAPH)))
    : TOC_ENTRY_UNITS;
  const bodyUnits = entryCount > 0 ? entryCount * perEntryUnits : TOC_EMPTY_UNITS;
  return titleUnits + bodyUnits;
}

/** Reservado para reglas por tipo (COVER, TOC…); v1: toda sección tras la primera abre en página nueva. */
function sectionStartsOnFreshPage(_sectionType: SectionType, isFirstSection: boolean): boolean {
  if (isFirstSection) return false;
  return true;
}

class Paginator {
  readonly bookId: string;
  readonly pages: RenderedPage[] = [];
  private readonly metrics: LayoutEngineMetrics;
  private readonly layoutSettings: BookLayoutSnapshot['layoutSettings'];
  private readonly bookStyles: BookStyleMap;
  private readonly textMeasurement: LayoutTextMeasurementAdapter | null;
  private readonly assetDimensions: Record<string, AssetDimensions>;
  /**
   * Hueco entre colocaciones. Con medición real es 0: cada bloque medido ya incluye
   * sus márgenes y el render los respeta sin colapsar (envoltorios flow-root).
   */
  private readonly blockGap: number;
  private currentIdx = 0;
  private used = 0;
  private forceNext = false;
  /** La página actual ya tiene un bloque anclado al pie: lo siguiente va a otra página. */
  private anchoredOnPage = false;

  constructor(
    bookId: string,
    metrics: LayoutEngineMetrics,
    layoutSettings: BookLayoutSnapshot['layoutSettings'],
    bookStyles: BookStyleMap,
    textMeasurement: LayoutTextMeasurementAdapter | null,
    assetDimensions: Record<string, AssetDimensions> = {},
  ) {
    this.bookId = bookId;
    this.metrics = metrics;
    this.layoutSettings = layoutSettings;
    this.bookStyles = bookStyles;
    this.textMeasurement = textMeasurement;
    this.assetDimensions = assetDimensions;
    this.blockGap = textMeasurement ? 0 : GAP_AFTER_BLOCK;
    this.appendContentPage();
  }

  /** Unidades del motor por mm (px CSS/mm en el navegador). */
  private unitsPerMm(): number {
    if (this.metrics.unitsPerMm && this.metrics.unitsPerMm > 0) return this.metrics.unitsPerMm;
    const wMm = this.metrics.contentWidthMm;
    return wMm && wMm > 0 ? this.metrics.pageBodyWidthUnits / wMm : 1;
  }

  private ptToUnits(pt: number): number {
    return pt * MM_PER_PT * this.unitsPerMm();
  }

  /**
   * Caja de una imagen en el flujo (no fillPage): ancho = % de la caja de texto,
   * alto según la proporción real del asset; si no cabe en una página se reduce
   * hasta caber. Devuelve la altura total (márgenes + imagen + pie) en unidades.
   */
  imageLayoutFor(block: DocumentBlock, maxUnits?: number): { units: number; box: PlacedImageBox } {
    const img = parseImageBlockContent(block.contentJson);
    const upm = this.unitsPerMm();
    const columnWidthMm = this.metrics.contentWidthMm ?? this.metrics.pageBodyWidthUnits / upm;
    const marginUnits = this.ptToUnits(IMAGE_BLOCK_MARGIN_PT) * 2;

    let captionUnits = 0;
    const caption = img.caption.trim();
    if (caption) {
      if (this.textMeasurement?.measureCaption) {
        const f = this.componentsConfig().figures;
        captionUnits = this.textMeasurement.measureCaption(caption, imageCaptionCss(f.captionStyle, f.accent));
      } else {
        const charsPerLine = Math.max(12, Math.round(this.metrics.charsPerLine * 1.25));
        const lines = Math.max(1, Math.ceil(caption.length / charsPerLine));
        captionUnits = this.ptToUnits(IMAGE_CAPTION_GAP_PT)
          + lines * this.ptToUnits(IMAGE_CAPTION_FONT_PT * IMAGE_CAPTION_LINE_HEIGHT);
      }
    }

    const dims = img.assetId ? this.assetDimensions[img.assetId] : undefined;
    let widthMm = columnWidthMm * (img.widthPercent / 100);
    let heightMm: number;
    if (!img.assetId) {
      heightMm = IMAGE_PLACEHOLDER_HEIGHT_MM;
    } else {
      const aspect = dims?.widthPx && dims?.heightPx && dims.widthPx > 0
        ? dims.heightPx / dims.widthPx
        : DEFAULT_IMAGE_ASPECT;
      heightMm = widthMm * aspect;
      const budgetUnits = Math.min(this.metrics.pageBodyHeightUnits, maxUnits ?? Number.POSITIVE_INFINITY);
      const maxHeightMm = Math.max(
        10,
        (budgetUnits - marginUnits - captionUnits) / upm,
      );
      if (heightMm > maxHeightMm) {
        heightMm = maxHeightMm;
        widthMm = heightMm / aspect;
      }
    }

    const units = Math.ceil(heightMm * upm + marginUnits + captionUnits);
    return { units, box: { widthMm, heightMm } };
  }

  private makePage(kind: RenderedPage['kind']): RenderedPage {
    const ix = this.pages.length;
    return {
      internalIndex:      ix,
      visualPageNumber:   ix + 1,
      physicalPageNumber: ix + 1,
      editorialPageNumber: null,
      editorialPageLabel: null,
      side:               pageSpreadSide(ix),
      kind,
      primarySectionId:   null,
      primarySectionType: null,
      primarySectionTitle: null,
      primarySectionSettingsJson: null,
      placements:         [],
      debugNotes:         [],
      layoutMeta: {
        bodyHeightUnits: this.metrics.pageBodyHeightUnits,
        usedContentUnits: 0,
      },
      editorial: {
        physicalPageNumber: ix + 1,
        numberingScope: null,
        editorialOrdinal: null,
        editorialLabel: null,
        showPageNumber: false,
        headerText: null,
        footerText: null,
      },
    };
  }

  private appendContentPage(): void {
    this.pages.push(this.makePage('content'));
    this.currentIdx = this.pages.length - 1;
    this.used = 0;
    this.anchoredOnPage = false;
  }

  private appendBlankPage(note: string): void {
    const p = this.makePage('editorial_blank');
    p.debugNotes.push(note);
    this.pages.push(p);
    this.currentIdx = this.pages.length - 1;
    this.used = 0;
    this.anchoredOnPage = false;
  }

  private touchPrimarySection(section: DocumentSection): void {
    const p = this.pages[this.currentIdx];
    if (!p.primarySectionId) {
      p.primarySectionId    = section.id;
      p.primarySectionType  = section.sectionType;
      p.primarySectionTitle = section.title;
      p.primarySectionSettingsJson = section.settingsJson ?? null;
    }
  }

  private bumpUsed(delta: number): void {
    this.used += delta;
    const p = this.pages[this.currentIdx];
    p.layoutMeta.usedContentUnits = this.used;
  }

  remaining(): number {
    return Math.max(0, this.metrics.pageBodyHeightUnits - this.used);
  }

  private placementGapBefore(): number {
    return this.pages[this.currentIdx].placements.length > 0 ? this.blockGap : 0;
  }

  private availableForPlacement(): number {
    return Math.max(0, this.remaining() - this.placementGapBefore());
  }

  /** Sangría y versalitas de los párrafos de la sección en curso (paragraph-typography.ts). */
  private paragraphTreat = new Map<string, ParagraphTreatment>();

  setParagraphTreatments(map: Map<string, ParagraphTreatment>): void {
    this.paragraphTreat = map;
  }

  private effectiveStyle(section: DocumentSection, block: DocumentBlock): BookStyleDefinition | null {
    const style = resolveEffectiveBookStyleForBlock(
      this.layoutSettings,
      { sectionType: section.sectionType },
      block,
    );
    const t = this.paragraphTreat.get(block.id);
    return style && t ? { ...style, textIndent: t.indentMm, leadSmallCaps: t.leadSmallCaps } : style;
  }

  private measureTextBlockUnits(
    block: DocumentBlock,
    section: DocumentSection,
    text: string,
    options: {
      continuedFromPreviousPage?: boolean;
      continuesOnNextPage?: boolean;
    } = {},
  ): MeasuredTextBlock | null {
    if (!this.textMeasurement) return null;
    const style = this.effectiveStyle(section, block);
    if (!style) return null;
    if (
      block.blockType !== 'HEADING_1'
      && block.blockType !== 'HEADING_2'
      && block.blockType !== 'HEADING_3'
      && block.blockType !== 'HEADING_4'
      && block.blockType !== 'HEADING_5'
      && block.blockType !== 'HEADING_6'
      && block.blockType !== 'PARAGRAPH'
      && block.blockType !== 'QUOTE'
      && block.blockType !== 'CENTERED_PHRASE'
    ) {
      return null;
    }
    return this.textMeasurement.measureTextBlock({
      blockType: block.blockType,
      text,
      style,
      continuedFromPreviousPage: options.continuedFromPreviousPage ?? false,
      continuesOnNextPage: options.continuesOnNextPage ?? false,
    });
  }

  /** Alto de una Etiqueta o Cita bíblica: medido en el navegador o estimado. */
  private compositeBlockUnits(block: DocumentBlock, section: DocumentSection): number {
    const style = this.effectiveStyle(section, block)
      ?? (block.blockType === 'BADGE' ? this.bookStyles.BADGE : this.bookStyles.VERSE_TEXT);
    if (this.textMeasurement?.measureHtml) {
      const html = compositeBlockHtml(block, style, this.bookStyles);
      if (html) return this.textMeasurement.measureHtml(html);
    }
    const lineUnits = (s: BookStyleDefinition) => this.ptToUnits(s.fontSize * s.lineHeight);
    if (block.blockType === 'BADGE') {
      return Math.ceil(lineUnits(style) * 1.7 + this.ptToUnits(style.marginTop + style.marginBottom));
    }
    const chars = charsPerLineForStyle(this.metrics.charsPerLine, style, this.bookStyles.PARAGRAPH);
    const textLines = block.contentText.trim() ? totalLinesForText(block.contentText, chars) : 0;
    const ref = this.bookStyles.VERSE_REFERENCE;
    return Math.ceil(
      textLines * lineUnits(style)
      + lineUnits(ref)
      + this.ptToUnits(16) + 2 * 3.4 * this.unitsPerMm() + this.ptToUnits(6),
    );
  }

  private estimateBlockHeightForPlacement(block: DocumentBlock, section: DocumentSection): number {
    if (block.blockType === 'BADGE' || block.blockType === 'VERSE') {
      return this.compositeBlockUnits(block, section);
    }
    const splitTitle = this.splitChapterTitle(block, section);
    if (splitTitle && this.textMeasurement?.measureHtml) {
      return this.textMeasurement.measureHtml(splitTitle);
    }
    if (block.blockType === 'LIST') {
      const m = this.listMetrics(block, section);
      return m.heightOf(0, m.items.length);
    }
    if (block.blockType === 'CODE') {
      const m = this.codeMetrics(block, section);
      return m.heightOf(0, m.total);
    }
    if (block.blockType === 'CALLOUT') {
      const m = this.calloutMetrics(block, section);
      return m.heightOf(0, m.total);
    }
    if (block.blockType === 'TABLE') {
      const m = this.tableMetrics(block, section);
      return m.heightOf(0, m.total);
    }
    const measured = this.measureTextBlockUnits(block, section, block.contentText, {
      continuedFromPreviousPage: false,
      continuesOnNextPage: false,
    });
    if (measured) return measured.totalUnits;

    const effectiveStyle = this.effectiveStyle(section, block);
    const paragraphStyle = this.bookStyles.PARAGRAPH;
    const roleStyle = effectiveStyle
      ?? (resolveBookStyleRoleForBlock(section.sectionType, block)
        ? this.bookStyles[resolveBookStyleRoleForBlock(section.sectionType, block)!]
        : null);
    const roleCharsPerLine = roleStyle
      ? charsPerLineForStyle(this.metrics.charsPerLine, roleStyle, paragraphStyle)
      : this.metrics.charsPerLine;

    switch (block.blockType) {
      case 'HEADING_1':
      case 'HEADING_2':
      case 'PARAGRAPH':
      case 'CENTERED_PHRASE':
        if (roleStyle) {
          return estimateTextBlockUnits(block.contentText, roleStyle, roleCharsPerLine);
        }
        break;
      case 'QUOTE':
        if (roleStyle) {
          return estimateQuoteFragmentUnits(
            totalLinesForText(block.contentText, roleCharsPerLine),
            roleStyle,
            false,
            false,
          );
        }
        break;
      case 'IMAGE': {
        const img = parseImageBlockContent(block.contentJson);
        if (img.fillPage) return Math.floor(this.metrics.pageBodyHeightUnits * 0.96);
        return this.imageLayoutFor(block).units;
      }
      case 'SEPARATOR':
        return this.textMeasurement
          ? separatorBlockHeightPx(parseSeparatorContent(block.contentJson))
          : 40;
      case 'PAGE_BREAK':
        return 0;
      case 'CHAPTER_OPENING':
        return Math.floor(this.metrics.pageBodyHeightUnits * 0.96);
      case 'TITLE_PAGE':
        return Math.floor(this.metrics.pageBodyHeightUnits * 0.98);
    }

    return estimateTextBlockUnits(block.contentText, paragraphStyle, this.metrics.charsPerLine);
  }

  private startNewContentPage(note?: string): void {
    this.appendContentPage();
    if (note) this.pages[this.currentIdx].debugNotes.push(note);
  }

  /**
   * Garantiza que el siguiente contenido empiece en una página del lado pedido
   * (convención v1: índice 0 = derecha/recto). Si hace falta, la página vacía actual
   * se convierte en blanco editorial o se inserta uno.
   */
  ensureStartOnSide(side: 'left' | 'right', reason: string): void {
    const other = side === 'right' ? 'left' : 'right';
    if (pageSpreadSide(this.currentIdx) === side && this.used === 0) return;
    if (pageSpreadSide(this.currentIdx) === side && this.used > 0) {
      this.startNewContentPage(`Nueva página antes de ${reason}`);
    }
    if (pageSpreadSide(this.currentIdx) === other) {
      const note = `Página en blanco editorial (${reason})`;
      const p = this.pages[this.currentIdx];
      if (this.used === 0 && p.placements.length === 0 && p.kind === 'content') {
        p.kind = 'editorial_blank';
        p.primarySectionId    = null;
        p.primarySectionType  = null;
        p.primarySectionTitle = null;
        p.primarySectionSettingsJson = null;
        p.debugNotes.push(note);
        this.appendContentPage();
      } else {
        this.appendBlankPage(note);
        this.appendContentPage();
      }
    }
  }

  /** Inicio de sección en recto (opción «Iniciar en página derecha»). */
  ensureStartOnRightPage(section: DocumentSection): void {
    if (!section.startOnRightPage) return;
    this.ensureStartOnSide('right', 'forzar inicio en recto');
  }

  beginSection(section: DocumentSection, isFirst: boolean, firstBlock?: DocumentBlock): void {
    if (sectionStartsOnFreshPage(section.sectionType, isFirst)) {
      if (this.used > 0) {
        this.startNewContentPage(`Inicio de sección: ${section.sectionType}`);
      } else if (!isFirst && this.pages[this.currentIdx].placements.length > 0) {
        // Nueva sección siempre en página nueva aunque la anterior acabara justo al filo
        // (p. ej. una portada cuya imagen de fondo no ocupa flujo). Si la página actual
        // está vacía —la dejó abierta una portadilla o apertura— se reutiliza: así no
        // aparece una página en blanco de más.
        this.startNewContentPage(`Nueva sección: ${section.sectionType}`);
      }
    }
    // Si la sección abre con una apertura de capítulo con lado fijo, ese lado manda:
    // p. ej. apertura en par (izquierda) → el texto empieza enfrente, en impar.
    const openingSide = firstBlock?.blockType === 'CHAPTER_OPENING'
      ? parseChapterOpeningContent(firstBlock.contentJson).startOn
      : 'next';
    if (openingSide === 'left' || openingSide === 'right') {
      this.ensureStartOnSide(openingSide, openingSide === 'left'
        ? 'apertura en página par'
        : 'apertura en página impar');
    } else {
      this.ensureStartOnRightPage(section);
    }
    this.touchPrimarySection(section);
  }

  private finishPageBreakBlock(): void {
    this.startNewContentPage('Bloque PAGE_BREAK');
    this.forceNext = false;
  }

  private placePlacement(
    section: DocumentSection,
    placed: PlacedBlock,
    height: number,
  ): void {
    this.touchPrimarySection(section);
    const p = this.pages[this.currentIdx];
    const gapBefore = this.placementGapBefore();
    const t = placed.block ? this.paragraphTreat.get(placed.block.id) : undefined;
    if (t) {
      // BookPage pinta con el mismo estilo que se midió.
      placed.textIndentMm = t.indentMm;
      placed.leadSmallCaps = t.leadSmallCaps;
    }
    p.placements.push(placed);
    this.bumpUsed(gapBefore + height);
  }

  private splitParagraph(
    text: string,
    maxUnits: number,
    continuedFromPreviousPage: boolean,
    paragraphStyle: BookStyleDefinition,
    minLinesAtPageBottom: number,
    minLinesAtPageTop: number,
  ): { first: string; rest: string; lineCount: number; startLine: number; widowOrphanAdjusted: boolean } | null {
    const lines = wrapTextToLines(
      text,
      charsPerLineForStyle(this.metrics.charsPerLine, paragraphStyle, this.bookStyles.PARAGRAPH),
    );
    if (lines.length <= 1) return null;
    if (lines.length <= minLinesAtPageBottom + minLinesAtPageTop) {
      return null;
    }

    let fitLines = maxParagraphLinesForUnits(maxUnits, continuedFromPreviousPage, paragraphStyle);
    if (fitLines <= 0) return null;

    if (fitLines >= lines.length) return null;

    const minFirstLines = Math.min(
      lines.length - minLinesAtPageTop,
      Math.max(minLinesAtPageBottom, 1),
    );
    if (fitLines < minFirstLines) return null;

    let widowOrphanAdjusted = false;
    const remainingLines = lines.length - fitLines;
    if (remainingLines > 0 && remainingLines < minLinesAtPageTop) {
      fitLines = lines.length - minLinesAtPageTop;
      widowOrphanAdjusted = true;
    }

    if (fitLines <= 0 || fitLines >= lines.length) return null;

    if (hasInlineMarkup(text)) {
      // Con formato en línea, el corte se hace sobre el texto visible y cada trozo se
      // vuelve Markdown equilibrado (no deja «**» abiertos entre páginas).
      const words = lines.slice(0, fitLines).join(' ').split(/\s+/u).filter(Boolean).length;
      const plain = inlinePlainText(text);
      const re = /\S+/gu;
      let cut = plain.length;
      for (let n = 0, m = re.exec(plain); m; m = re.exec(plain)) {
        if (++n === words) { cut = m.index + m[0].length; break; }
      }
      const first = sliceInline(text, 0, cut).replace(/\s+$/u, '');
      const rest = sliceInline(text, cut).replace(/^\s+/u, '');
      if (first && rest) return { first, rest, lineCount: fitLines, startLine: 0, widowOrphanAdjusted };
      return null;
    }

    return {
      first: lines.slice(0, fitLines).join('\n'),
      rest: lines.slice(fitLines).join('\n'),
      lineCount: fitLines,
      startLine: 0,
      widowOrphanAdjusted,
    };
  }

  private minimumNextBlockUnits(next: DocumentBlock, section: DocumentSection): number {
    const paragraphStyle = this.bookStyles.PARAGRAPH;
    const roleStyle = this.effectiveStyle(section, next)
      ?? (resolveBookStyleRoleForBlock(section.sectionType, next)
        ? this.bookStyles[resolveBookStyleRoleForBlock(section.sectionType, next)!]
        : paragraphStyle);
    const roleChars = charsPerLineForStyle(this.metrics.charsPerLine, roleStyle, paragraphStyle);

    if (next.blockType === 'PARAGRAPH') {
      return estimateParagraphFragmentUnits(HEADING_KEEP_WITH_NEXT_LINES, false, this.bookStyles.PARAGRAPH, false);
    }
    if (next.blockType === 'CALLOUT') {
      const m = this.calloutMetrics(next, section);
      return Math.min(m.heightOf(0, m.total), this.metrics.pageBodyHeightUnits);
    }
    if (next.blockType === 'TABLE') {
      const m = this.tableMetrics(next, section);
      return m.heightOf(0, Math.min(m.total, m.total <= 6 ? m.total : 2));
    }
    if (next.blockType === 'CODE') {
      // Un título no se queda solo al pie: debe caber el código entero si es corto o
      // sus primeros renglones.
      const m = this.codeMetrics(next, section);
      const keep = this.codeConfig().keepTogetherLines;
      return m.heightOf(0, m.total <= keep ? m.total : Math.min(m.total, 3));
    }
    if (next.blockType === 'LIST') {
      // Un título no se queda solo al pie: debe caber al menos el primer elemento.
      // (dos si la lista es larga: la lista tampoco deja un solo elemento al pie).
      const m = this.listMetrics(next, section);
      return m.heightOf(0, Math.min(m.items.length > 2 ? 2 : 1, m.items.length));
    }
    if (next.blockType === 'QUOTE') {
      return estimateQuoteFragmentUnits(
        Math.min(3, totalLinesForText(next.contentText, roleChars)),
        roleStyle,
      );
    }
    if (next.blockType === 'CENTERED_PHRASE') {
      return Math.min(
        estimateTextBlockUnits(next.contentText, roleStyle, roleChars),
        SHORT_SPECIAL_BLOCK_MAX_UNITS,
      );
    }
    return Math.min(
      this.estimateBlockHeightForPlacement(next, section),
      180,
    );
  }

  private shouldMoveHeadingWithNext(
    block: DocumentBlock,
    section: DocumentSection,
    next: DocumentBlock | undefined,
  ): boolean {
    if ((block.blockType !== 'HEADING_1' && block.blockType !== 'HEADING_2' && block.blockType !== 'BADGE') || !next) return false;
    if (isBlockAnchoredBottomInSection(block, section) || isBlockAnchoredBottomInSection(next, section)) return false;
    if (this.used === 0) return false;

    const resolvedHeadingUnits = this.estimateBlockHeightForPlacement(block, section);
    const nextUnits = this.minimumNextBlockUnits(next, section);
    const requiredUnits = resolvedHeadingUnits + this.blockGap + nextUnits;

    return requiredUnits > this.availableForPlacement();
  }

  private shouldPreferFreshPageForSpecialBlock(
    block: DocumentBlock,
    section: DocumentSection,
    blockHeight: number,
  ): boolean {
    if (this.used === 0) return false;
    if (isBlockAnchoredBottomInSection(block, section)) return false;
    if (
      block.blockType !== 'QUOTE'
      && block.blockType !== 'CENTERED_PHRASE'
      && block.blockType !== 'SEPARATOR'
    ) {
      return false;
    }

    const crampedFit = this.availableForPlacement() - blockHeight < SPECIAL_BLOCK_MIN_BOTTOM_BREATHING_ROOM;
    return blockHeight <= SHORT_SPECIAL_BLOCK_MAX_UNITS && crampedFit;
  }

  private placeParagraphFlow(
    block: DocumentBlock,
    section: DocumentSection,
  ): void {
    const paragraphStyle = this.effectiveStyle(section, block) ?? this.bookStyles.PARAGRAPH;
    const paragraphChars = charsPerLineForStyle(this.metrics.charsPerLine, paragraphStyle, paragraphStyle);
    const totalLines = wrapTextToLines(block.contentText, paragraphChars);
    const measuredWhole = this.measureTextBlockUnits(block, section, block.contentText, {
      continuedFromPreviousPage: false,
      continuesOnNextPage: false,
    });
    const totalUnits = measuredWhole?.totalUnits ?? estimateTextBlockUnits(block.contentText, paragraphStyle, paragraphChars);
    const totalLineCount = measuredWhole?.lineCount ?? totalLines.length;
    const shouldKeepWhole = block.keepTogether
      && totalLineCount <= KEEP_TOGETHER_MAX_PARAGRAPH_LINES
      && totalUnits <= this.metrics.pageBodyHeightUnits;

    if (shouldKeepWhole && totalUnits > this.availableForPlacement() && this.used > 0) {
      this.startNewContentPage('keepTogether en párrafo');
    }

    if (
      !this.textMeasurement
      &&
      !shouldKeepWhole
      && totalUnits <= this.metrics.pageBodyHeightUnits
      && this.used > 0
      && maxParagraphLinesForUnits(this.availableForPlacement(), false, paragraphStyle) < Math.min(totalLines.length, MIN_PARAGRAPH_LINES_PER_FRAGMENT)
    ) {
      this.startNewContentPage('Evitar huérfana al final de página');
    }

    if (shouldKeepWhole || totalUnits <= this.availableForPlacement()) {
      this.placePlacement(section, {
        block,
        estimatedUnits: totalUnits,
        debugMeta: {
          fragmented: false,
          keepTogetherApplied: shouldKeepWhole,
        },
      }, totalUnits);
      if (block.pageBreakAfter) this.forceNext = true;
      return;
    }

    let remainingText = block.contentText;
    let lineOffset = 0;
    let fragmentIndex = 0;
    let continued = false;

    while (remainingText.trim().length > 0) {
      if (
        !this.textMeasurement
        && this.availableForPlacement() < estimateParagraphFragmentUnits(MIN_PARAGRAPH_LINES_PER_FRAGMENT, continued, paragraphStyle, true)
      ) {
        if (this.used > 0) {
          this.startNewContentPage('Continuación de párrafo');
          continued = true;
          continue;
        }
      }

      const availableUnits = this.availableForPlacement();
      const fitBudgetUnits = availableUnits + PARAGRAPH_FIT_TOLERANCE_UNITS;
      const measuringContinuation = continued || lineOffset > 0;
      const tailLines = wrapTextToLines(remainingText, paragraphChars);
      const minLinesAtPageTopForSplit = tailLines.length <= 4 ? 1 : MIN_PARAGRAPH_LINES_AT_PAGE_TOP;
      const minLinesAtPageBottomForSplit =
        availableUnits < estimateParagraphFragmentUnits(2, measuringContinuation, paragraphStyle, true)
          ? 1
          : MIN_PARAGRAPH_LINES_AT_PAGE_BOTTOM;
      const measuredTail = this.measureTextBlockUnits(block, section, remainingText, {
        continuedFromPreviousPage: measuringContinuation,
        continuesOnNextPage: false,
      });
      const tailUnits = measuredTail?.totalUnits
        ?? estimateParagraphFragmentUnits(tailLines.length, continued, paragraphStyle, false);

      if (
        tailUnits <= fitBudgetUnits
        || this.used === 0 && tailUnits <= this.metrics.pageBodyHeightUnits + PARAGRAPH_FIT_TOLERANCE_UNITS
      ) {
        this.placePlacement(section, {
          block,
          textOverride: remainingText,
          estimatedUnits: tailUnits,
          debugMeta: {
            fragmented: continued || lineOffset > 0,
            continuedFromPreviousPage: continued || lineOffset > 0,
            continuesOnNextPage: false,
            fragmentLineStart: lineOffset,
            fragmentLineCount: measuredTail?.lineCount ?? tailLines.length,
            fragmentIndex,
            wasSplit: continued || lineOffset > 0,
            keepTogetherApplied: shouldKeepWhole,
            nonFragmentable: false,
          },
        }, tailUnits);
        break;
      }

      const split = this.splitParagraph(
        remainingText,
        fitBudgetUnits,
        measuringContinuation,
        paragraphStyle,
        minLinesAtPageBottomForSplit,
        minLinesAtPageTopForSplit,
      );
      const estimatedMaxLines = maxParagraphLinesForUnits(
        fitBudgetUnits,
        continued || lineOffset > 0,
        paragraphStyle,
      );
      const measuredHeuristicSplit = this.textMeasurement && split
        ? (() => {
          const measured = this.textMeasurement!.measureTextBlock({
            blockType: 'PARAGRAPH',
            text: split.first,
            style: paragraphStyle,
            continuedFromPreviousPage: continued || lineOffset > 0,
            continuesOnNextPage: true,
          });
          if (measured.totalUnits > fitBudgetUnits) return null;
          return {
            first: split.first,
            rest: split.rest,
            lineCount: measured.lineCount,
            widowOrphanAdjusted: split.widowOrphanAdjusted,
            measuredUnits: measured.totalUnits,
          };
        })()
        : null;
      const measuredSplit = this.textMeasurement
        ? this.textMeasurement.splitParagraph({
          text: remainingText,
          style: paragraphStyle,
          availableUnits: fitBudgetUnits,
          continuedFromPreviousPage: measuringContinuation,
          minLinesAtPageBottom: minLinesAtPageBottomForSplit,
          minLinesAtPageTop: minLinesAtPageTopForSplit,
        })
        : null;
      const estimatedSplit = this.textMeasurement ? null : split;
      if (!estimatedSplit && !measuredSplit && !measuredHeuristicSplit) {
        if (tailUnits > this.availableForPlacement() && this.used > 0) {
          this.startNewContentPage('Continuación de párrafo');
          continued = true;
          continue;
        }
        this.placePlacement(section, {
          block,
          textOverride: remainingText,
          estimatedUnits: tailUnits,
          debugMeta: {
            fragmented: continued || lineOffset > 0,
            continuedFromPreviousPage: continued || lineOffset > 0,
            continuesOnNextPage: false,
            fragmentLineStart: lineOffset,
            fragmentLineCount: measuredTail?.lineCount ?? tailLines.length,
            fragmentIndex,
            wasSplit: continued || lineOffset > 0,
            keepTogetherApplied: shouldKeepWhole,
            nonFragmentable: false,
          },
        }, tailUnits);
        break;
      }

      const effectiveSplit = measuredSplit
        ? {
          first: measuredSplit.first,
          rest: measuredSplit.rest,
          lineCount: measuredSplit.fragmentLineCount,
          widowOrphanAdjusted: measuredSplit.widowOrphanAdjusted,
          measuredUnits: measuredSplit.measuredUnits,
        }
        : measuredHeuristicSplit
          ? measuredHeuristicSplit
          : {
          first: split!.first,
          rest: split!.rest,
          lineCount: split!.lineCount,
          widowOrphanAdjusted: split!.widowOrphanAdjusted,
          measuredUnits: estimateParagraphFragmentUnits(
            split!.lineCount,
            continued || lineOffset > 0,
            paragraphStyle,
            true,
          ),
        };
      const h = effectiveSplit.measuredUnits;
      this.placePlacement(section, {
        block,
        textOverride: effectiveSplit.first,
        estimatedUnits: h,
        debugMeta: {
          fragmented: true,
          continuedFromPreviousPage: continued || lineOffset > 0,
          continuesOnNextPage: true,
          fragmentLineStart: lineOffset,
          fragmentLineCount: effectiveSplit.lineCount,
          fragmentIndex,
          wasSplit: true,
          remainingTextPreview: effectiveSplit.rest.slice(0, 120),
          keepTogetherApplied: shouldKeepWhole,
          widowOrphanAdjusted: effectiveSplit.widowOrphanAdjusted,
          nonFragmentable: false,
        },
      }, h);

      remainingText = effectiveSplit.rest;
      lineOffset += effectiveSplit.lineCount;
      fragmentIndex += 1;
      this.startNewContentPage('Continuación de párrafo fragmentado');
      continued = true;
    }

    if (block.pageBreakAfter) this.forceNext = true;
  }

  placeToc(
    section: DocumentSection,
    tocEntries: TocEntry[],
    tocConfig: TocConfig,
  ): void {
    let index = 0;
    let showTitleInChunk = tocConfig.showTitle;
    const tocEntryUnits = Math.max(
      18,
      estimateTextBlockUnits(
        'Entrada de índice',
        this.bookStyles.TOC_ENTRY,
        charsPerLineForStyle(50, this.bookStyles.TOC_ENTRY, this.bookStyles.PARAGRAPH),
      ),
    );
    const tocTitleUnits = estimateTextBlockUnits(
      tocConfig.titleText || 'Índice',
      this.bookStyles.HEADING_1,
      charsPerLineForStyle(36, this.bookStyles.HEADING_1, this.bookStyles.PARAGRAPH),
    );
    const maxEntriesPerFreshPage = Math.max(
      1,
      Math.floor(
        (this.metrics.pageBodyHeightUnits - (showTitleInChunk ? tocTitleUnits : 0)) / tocEntryUnits,
      ),
    );

    if (tocEntries.length === 0) {
      const height = estimateTocUnits(0, showTitleInChunk, this.bookStyles);
      if (height > this.availableForPlacement() && this.used > 0) {
        this.startNewContentPage('Continuación de TOC');
      }
      this.placePlacement(section, {
        block: null,
        estimatedUnits: height,
        tocEntries: [],
        tocConfig: { ...tocConfig, showTitle: showTitleInChunk },
        syntheticType: 'TOC',
      }, height);
      return;
    }

    // Con medidor real: alto exacto de cada fila (una entrada puede ocupar dos líneas).
    if (this.textMeasurement?.measureHtml) {
      this.placeTocMeasured(section, tocEntries, tocConfig, showTitleInChunk);
      return;
    }

    while (index < tocEntries.length) {
      if (this.availableForPlacement() < tocEntryUnits * 2 && this.used > 0) {
        this.startNewContentPage('Continuación de TOC');
      }

      const availableUnits = this.availableForPlacement() - (showTitleInChunk ? tocTitleUnits : 0);
      const fitCount = Math.max(
        1,
        Math.min(
          tocEntries.length - index,
          Math.floor(Math.max(availableUnits, tocEntryUnits) / tocEntryUnits),
        ),
      );
      const chunkCount = Math.min(fitCount, maxEntriesPerFreshPage);
      const chunk = tocEntries.slice(index, index + chunkCount);
      const height = estimateTocUnits(chunk.length, showTitleInChunk, this.bookStyles);

      if (height > this.availableForPlacement() && this.used > 0) {
        this.startNewContentPage('Continuación de TOC');
        continue;
      }

      this.placePlacement(section, {
        block: null,
        estimatedUnits: height,
        tocEntries: chunk,
        tocConfig: { ...tocConfig, showTitle: showTitleInChunk },
        syntheticType: 'TOC',
      }, height);

      index += chunk.length;
      showTitleInChunk = false;
    }
  }

  /** Índice con alturas medidas (mismo HTML que pinta BookPage: toc-html.ts). */
  private placeTocMeasured(
    section: DocumentSection,
    tocEntries: TocEntry[],
    tocConfig: TocConfig,
    showTitleFirst: boolean,
  ): void {
    const measure = (html: string) => this.textMeasurement!.measureHtml!(html);
    const titleUnits = measure(tocChunkHtml([], { ...tocConfig, showTitle: true }, this.bookStyles));
    const rowOpts = { showDotLeaders: tocConfig.showDotLeaders, labelColumn: tocConfig.labelColumn, accent: this.componentsConfig().headings.labelColor };
    // Fila medida con un número de página de ancho típico si aún no se conoce.
    const rowUnits = tocEntries.map(e => measure(
      tocRowHtml({ ...e, pageNumberVisible: e.pageNumberVisible ?? '000' }, this.bookStyles, rowOpts),
    ));
    let index = 0;
    let showTitle = showTitleFirst;
    while (index < tocEntries.length) {
      const avail = this.availableForPlacement();
      let height = showTitle ? titleUnits + TOC_TITLE_GAP_PX : 0;
      let count = 0;
      while (index + count < tocEntries.length) {
        const add = rowUnits[index + count] + (count > 0 ? tocRowGapPx(tocRowKind(tocEntries[index + count]!)) : 0);
        if (height + add > avail) break;
        height += add;
        count++;
      }
      if (count === 0) {
        if (this.used > 0) {
          this.startNewContentPage('Continuación de TOC');
          continue;
        }
        // Ni una fila cabe en una página vacía: se coloca igual para no entrar en bucle.
        count = 1;
        height += rowUnits[index];
      }
      const chunk = tocEntries.slice(index, index + count);
      this.placePlacement(section, {
        block: null,
        estimatedUnits: height,
        tocEntries: chunk,
        tocConfig: { ...tocConfig, showTitle },
        syntheticType: 'TOC',
      }, height);
      index += count;
      showTitle = false;
      if (index < tocEntries.length) this.startNewContentPage('Continuación de TOC');
    }
  }

  /** Alto de cada elemento de una lista y función para el alto de un trozo [a, b). */
  private listMetrics(block: DocumentBlock, section: DocumentSection): {
    items: ListItem[];
    heightOf: (start: number, end: number) => number;
  } {
    const style = this.effectiveStyle(section, block) ?? this.bookStyles.LIST;
    const items = parseListMarkdown(block.contentText);
    const gap = listItemGapPx(style);
    const margins = listMarginsPx(style);
    const measureHtml = this.textMeasurement?.measureHtml?.bind(this.textMeasurement);
    const chars = charsPerLineForStyle(this.metrics.charsPerLine, style, this.bookStyles.PARAGRAPH);
    const itemUnits = items.map(it => (measureHtml
      ? measureHtml(listItemAloneHtml(it, style))
      : estimateTextBlockUnits(inlinePlainText(it.text), { ...style, marginTop: 0, marginBottom: 0 }, Math.max(10, chars - 4 - it.level * 3))));
    const heightOf = (start: number, end: number) => {
      if (end <= start) return 0;
      let h = 0;
      for (let i = start; i < end; i++) h += itemUnits[i]!;
      h += gap * (end - start - 1);
      if (start === 0) h += margins.top;
      if (end >= items.length) h += margins.bottom;
      return Math.ceil(h);
    };
    return { items, heightOf };
  }

  private codeConfigCache: CodeConfig | null = null;
  private codeConfig(): CodeConfig {
    return (this.codeConfigCache ??= parseCodeConfig(this.layoutSettings.codeConfigJson));
  }

  /** Cuerpo del código del libro (pt): el del rol «Código», ajustado al ancho de la caja. */
  private codeFontPt(style: BookStyleDefinition): number {
    const widthMm = codeTextWidthMm(getEngineContentBoxMm(this.layoutSettings).contentWidthMm);
    return fittedCodeFontPt(style.fontSize, widthMm, this.codeConfig());
  }

  /**
   * Alto de cada renglón de un bloque de código (medido en el DOM con el mismo HTML que
   * se pinta) y función para el alto de un trozo [a, b).
   */
  private codeMetrics(block: DocumentBlock, section: DocumentSection): {
    total: number;
    fontPt: number;
    heightOf: (start: number, end: number) => number;
  } {
    const style = this.effectiveStyle(section, block) ?? this.bookStyles.CODE;
    const content = parseCodeContent(block.contentJson);
    const config = this.codeConfig();
    const fontPt = this.codeFontPt(style);
    const total = codeLineCount(block.contentText);
    const mTop = style.marginTop * (96 / 72);
    const mBottom = style.marginBottom * (96 / 72);
    let lineUnits: number[];
    let frame: number;
    const parts = this.textMeasurement?.measureHtmlParts;
    if (parts) {
      const lines = codeLinesHtml(block.contentText, content, config);
      const html = codeBlockHtml(lines, { variant: content.variant, config, style, fontPt, start: 0, end: lines.length, total: lines.length });
      const r = parts.call(this.textMeasurement, html, '.cl');
      lineUnits = r.parts;
      frame = Math.max(0, r.total - r.parts.reduce((a, b) => a + b, 0) - mTop - mBottom);
    } else {
      // Sin DOM (pruebas): renglones por columnas a partir del avance monoespaciado.
      const { pt, lh } = codeVariantMetrics(content.variant, fontPt, style.lineHeight);
      const widthPt = (codeTextWidthMm(getEngineContentBoxMm(this.layoutSettings).contentWidthMm) * 72) / 25.4;
      const cols = Math.max(10, Math.floor(widthPt / (pt * 0.6)));
      const linePx = pt * lh * (96 / 72);
      lineUnits = block.contentText.replace(/\r\n/g, '\n').replace(/\n+$/, '').split('\n')
        .map((l: string) => linePx * Math.max(1, Math.ceil(l.replace(/\t/g, '    ').length / cols)));
      frame = 2 * 3.2 * this.unitsPerMm();
    }
    const heightOf = (start: number, end: number) => {
      if (end <= start) return 0;
      let h = frame;
      for (let i = start; i < end; i++) h += lineUnits[i] ?? 0;
      if (start === 0) h += mTop;
      if (end >= total) h += mBottom;
      return Math.ceil(h);
    };
    return { total, fontPt, heightOf };
  }

  /**
   * Código en el flujo. Hasta `keepTogetherLines` renglones no se parte (pasa entero a
   * la página siguiente si no cabe); más largo, se parte por renglones dejando al menos
   * 3 renglones a cada lado del corte.
   */
  private placeCodeFlow(block: DocumentBlock, section: DocumentSection): void {
    const { total, fontPt, heightOf } = this.codeMetrics(block, section);
    const keepLines = this.codeConfig().keepTogetherLines;
    const MIN_SIDE = 3;
    const whole = heightOf(0, total);
    const place = (start: number, end: number, fragmentIndex: number) => {
      const h = heightOf(start, end);
      this.placePlacement(section, {
        block,
        estimatedUnits: h,
        codeRange: { start, end },
        codeFontPt: fontPt,
        debugMeta: {
          fragmented: start > 0 || end < total,
          continuedFromPreviousPage: start > 0,
          continuesOnNextPage: end < total,
          fragmentIndex,
          wasSplit: start > 0 || end < total,
          nonFragmentable: total <= keepLines,
        },
      }, h);
    };

    if (whole <= this.availableForPlacement()) {
      place(0, total, 0);
      if (block.pageBreakAfter) this.forceNext = true;
      return;
    }
    const fitsOnFreshPage = whole <= this.metrics.pageBodyHeightUnits;
    if ((total <= keepLines || block.keepTogether) && fitsOnFreshPage) {
      if (this.used > 0) this.startNewContentPage('Bloque de código entero en la página siguiente');
      place(0, total, 0);
      if (block.pageBreakAfter) this.forceNext = true;
      return;
    }

    let start = 0;
    let fragmentIndex = 0;
    while (start < total) {
      const avail = this.availableForPlacement();
      if (heightOf(start, total) <= avail) {
        place(start, total, fragmentIndex);
        break;
      }
      let end = start;
      while (end < total && heightOf(start, end + 1) <= avail) end++;
      // Huérfanas y viudas: al menos MIN_SIDE renglones a cada lado del corte.
      if (total - end < MIN_SIDE) end = Math.max(start, total - MIN_SIDE);
      if (end - start < MIN_SIDE && total - start > MIN_SIDE) end = start;
      if (end === start) {
        if (this.used > 0) {
          this.startNewContentPage('Continuación de código');
          continue;
        }
        end = Math.min(total, start + 1); // un renglón más alto que la página: se coloca igual
      }
      place(start, end, fragmentIndex++);
      start = end;
      if (start < total) this.startNewContentPage('Continuación de código');
    }
    if (block.pageBreakAfter) this.forceNext = true;
  }

  /**
   * HTML del Título 1 partido («CAPÍTULO 9» + nombre + filete) o null si el bloque no
   * es un título de capítulo con etiqueta o el libro no usa ese estilo.
   */
  private splitChapterTitle(block: DocumentBlock, section: DocumentSection): string | null {
    if (block.blockType !== 'HEADING_1') return null;
    const cfg = this.componentsConfig();
    if (cfg.headings.chapterStyle !== 'split') return null;
    const parts = splitTitleParts(block, section.sectionType);
    if (!parts) return null;
    const style = this.effectiveStyle(section, block) ?? this.bookStyles.HEADING_1;
    return splitChapterTitleHtml(parts.label, parts.name, style, cfg, this.layoutSettings.headingFontFamily ?? null);
  }

  /** Página de Parte: composición a página completa (sin flujo, cabecera ni folio). */
  placePart(section: DocumentSection, data: PartPageData): void {
    if (this.used > 0 || this.pages[this.currentIdx].placements.length > 0) this.startNewContentPage('Página de Parte');
    this.placePlacement(section, {
      block: null,
      estimatedUnits: this.metrics.pageBodyHeightUnits,
      fullPageComposition: true,
      syntheticType: 'PART',
      partData: data,
    }, this.metrics.pageBodyHeightUnits);
    this.startNewContentPage('Tras la página de Parte');
  }

  private structureCache = new Map<string, ReturnType<typeof parseSectionStructure>>();
  private sectionStructure(section: DocumentSection) {
    let s = this.structureCache.get(section.id);
    if (!s) { s = parseSectionStructure(section.settingsJson); this.structureCache.set(section.id, s); }
    return s;
  }

  private componentsConfigCache: ComponentsConfig | null = null;
  private componentsConfig(): ComponentsConfig {
    return (this.componentsConfigCache ??= parseComponentsConfig(this.layoutSettings.componentsConfigJson));
  }

  /**
   * Medidas de un bloque compuesto que se puede partir en «partes» (caja: párrafos,
   * listas y código; tabla: filas). `html(a, b)` arma el trozo [a, b). Con DOM se mide
   * el bloque entero una vez (measureHtmlParts) y se deduce el marco; sin DOM, se estima.
   */
  private partedMetrics(
    total: number,
    fullHtml: () => string,
    selector: string,
    opts: {
      /** Alto que solo lleva el primer trozo (etiqueta de la caja) — índice en `parts`. */
      leadingPart?: boolean;
      /** Alto que lleva cada trozo además de sus partes (cabecera de la tabla) — índice en `parts`. */
      repeatedPart?: boolean;
      /** Alto que solo lleva el último trozo (pie de la tabla) — último índice en `parts`. */
      trailingPart?: boolean;
      gap: number;
      marginTopPx: number;
      marginBottomPx: number;
      estimatePart: (i: number) => number;
      estimateFrame: number;
    },
  ): { total: number; heightOf: (start: number, end: number) => number } {
    let lead = 0, repeated = 0, trail = 0, frame = opts.estimateFrame;
    let partUnits: number[] = Array.from({ length: total }, (_, i) => opts.estimatePart(i));
    const measure = this.textMeasurement?.measureHtmlParts;
    if (measure && total > 0) {
      const r = measure.call(this.textMeasurement, fullHtml(), selector);
      const parts = [...r.parts];
      if (opts.repeatedPart) repeated = parts.shift() ?? 0;
      if (opts.leadingPart) lead = parts.shift() ?? 0;
      if (opts.trailingPart && parts.length > total) trail = parts.pop() ?? 0;
      partUnits = parts.slice(0, total);
      while (partUnits.length < total) partUnits.push(0);
      const sum = partUnits.reduce((a, b) => a + b, 0);
      frame = Math.max(0, r.total - sum - lead - repeated - trail - opts.gap * Math.max(0, total - 1)
        - opts.marginTopPx - opts.marginBottomPx);
    }
    const heightOf = (start: number, end: number) => {
      if (end <= start) return 0;
      let h = frame + repeated + opts.gap * (end - start - 1);
      for (let i = start; i < end; i++) h += partUnits[i] ?? 0;
      if (start === 0) h += lead + opts.marginTopPx;
      if (end >= total) h += trail + opts.marginBottomPx;
      return Math.ceil(h);
    };
    return { total, heightOf };
  }

  private calloutMetrics(block: DocumentBlock, section: DocumentSection) {
    const style = this.effectiveStyle(section, block) ?? this.bookStyles.CALLOUT;
    const content = parseCalloutContent(block.contentJson);
    const parts = parseCalloutBody(block.contentText);
    const codeFontPt = this.codeFontPt(this.bookStyles.CODE);
    const opts = {
      config: this.componentsConfig(), style, bookStyles: this.bookStyles, codeConfig: this.codeConfig(),
      codeFontPt, labelFontFamily: this.layoutSettings.headingFontFamily ?? null,
    };
    const chars = charsPerLineForStyle(this.metrics.charsPerLine, style, this.bookStyles.PARAGRAPH);
    const hasLabel = !!(content.label || calloutStyleFor(opts.config, content.kind).label);
    const m = this.partedMetrics(parts.length, () => calloutHtml(parts, content, { ...opts, start: 0, end: parts.length }), '.co-label, .cp', {
      leadingPart: hasLabel,
      gap: calloutPartGapPx(style),
      marginTopPx: style.marginTop * (96 / 72),
      marginBottomPx: style.marginBottom * (96 / 72),
      estimatePart: i => {
        const p = parts[i]!;
        const text = p.type === 'p' ? p.text : p.type === 'list' ? p.items.map(it => it.text).join(' ') : p.code;
        return estimateTextBlockUnits(inlinePlainText(text), { ...style, marginTop: 0, marginBottom: 0 }, Math.max(10, chars - 6));
      },
      estimateFrame: 6 * this.unitsPerMm() + 14,
    });
    return { ...m, codeFontPt };
  }

  private tableMetrics(block: DocumentBlock, section: DocumentSection) {
    const style = this.effectiveStyle(section, block) ?? this.bookStyles.TABLE;
    const content = parseTableContent(block.contentJson);
    const t = parseTableMarkdown(block.contentText);
    const opts = { config: this.componentsConfig(), style, content, labelFontFamily: this.layoutSettings.headingFontFamily ?? null };
    const lineUnits = this.ptToUnits(style.fontSize * style.lineHeight);
    return this.partedMetrics(t.rows.length, () => tableHtml(t, { ...opts, start: 0, end: t.rows.length }), 'tr, .tbl-cap', {
      repeatedPart: true,
      trailingPart: !!content.caption.trim(),
      gap: 0,
      marginTopPx: style.marginTop * (96 / 72),
      marginBottomPx: style.marginBottom * (96 / 72),
      estimatePart: i => lineUnits * Math.max(1, ...t.rows[i]!.map(c => Math.ceil(inlinePlainText(c).length / 30))) + 4 * this.unitsPerMm() * 0.7,
      estimateFrame: lineUnits + 3 * this.unitsPerMm(),
    });
  }

  /**
   * Bloque compuesto partible (caja o tabla). No se parte si cabe en una página: pasa
   * entero a la siguiente. Si es más alto que una página, se parte entre partes con al
   * menos `minPerFragment` en cada trozo.
   */
  private placePartedFlow(
    block: DocumentBlock,
    section: DocumentSection,
    m: { total: number; heightOf: (start: number, end: number) => number },
    rangeKey: 'calloutRange' | 'tableRange',
    minPerFragment: number,
    extra: Partial<PlacedBlock> = {},
    splitAlways = false,
  ): void {
    const { total, heightOf } = m;
    const place = (start: number, end: number, fragmentIndex: number) => {
      const h = heightOf(start, end);
      this.placePlacement(section, {
        block,
        estimatedUnits: h,
        [rangeKey]: { start, end },
        ...extra,
        debugMeta: {
          fragmented: start > 0 || end < total,
          continuedFromPreviousPage: start > 0,
          continuesOnNextPage: end < total,
          fragmentIndex,
          wasSplit: start > 0 || end < total,
          nonFragmentable: false,
        },
      }, h);
    };
    const whole = heightOf(0, total);
    if (total === 0 || whole <= this.availableForPlacement()) {
      place(0, total, 0);
      if (block.pageBreakAfter) this.forceNext = true;
      return;
    }
    if ((!splitAlways || block.keepTogether) && whole <= this.metrics.pageBodyHeightUnits) {
      if (this.used > 0) this.startNewContentPage(`${block.blockType} entero en la página siguiente`);
      place(0, total, 0);
      if (block.pageBreakAfter) this.forceNext = true;
      return;
    }
    let start = 0;
    let fragmentIndex = 0;
    while (start < total) {
      const avail = this.availableForPlacement();
      if (heightOf(start, total) <= avail) { place(start, total, fragmentIndex); break; }
      let end = start;
      while (end < total && heightOf(start, end + 1) <= avail) end++;
      if (total - end < minPerFragment && end > start) end = Math.max(start, total - minPerFragment);
      if (end - start < minPerFragment && total - start > minPerFragment) end = start;
      if (end === start) {
        if (this.used > 0) { this.startNewContentPage(`Continuación de ${block.blockType}`); continue; }
        end = Math.min(total, start + 1);
      }
      place(start, end, fragmentIndex++);
      start = end;
      if (start < total) this.startNewContentPage(`Continuación de ${block.blockType}`);
    }
    if (block.pageBreakAfter) this.forceNext = true;
  }

  /** Lista en el flujo: se parte entre páginas por elementos (nunca dentro de uno). */
  private placeListFlow(block: DocumentBlock, section: DocumentSection): void {
    const { items, heightOf } = this.listMetrics(block, section);
    if (items.length === 0) {
      this.placePlacement(section, { block, estimatedUnits: 0, listRange: { start: 0, end: 0 } }, 0);
      return;
    }
    const total = heightOf(0, items.length);
    // keepTogether: la lista entera en una página si cabe en una.
    if (block.keepTogether && total <= this.metrics.pageBodyHeightUnits && total > this.availableForPlacement() && this.used > 0) {
      this.startNewContentPage('keepTogether en lista');
    }
    let start = 0;
    let fragmentIndex = 0;
    while (start < items.length) {
      const avail = this.availableForPlacement();
      let end = start;
      while (end < items.length && heightOf(start, end + 1) <= avail) end++;
      // Evitar un solo elemento al pie si quedan varios (huérfana de lista).
      if (end === start + 1 && items.length - start > 2 && this.used > 0 && start === 0) end = start;
      if (end === start) {
        if (this.used > 0) {
          this.startNewContentPage('Continuación de lista');
          continue;
        }
        end = start + 1; // un elemento más alto que la página: se coloca igual
      }
      const h = heightOf(start, end);
      this.placePlacement(section, {
        block,
        estimatedUnits: h,
        listRange: { start, end },
        debugMeta: {
          fragmented: start > 0 || end < items.length,
          continuedFromPreviousPage: start > 0,
          continuesOnNextPage: end < items.length,
          fragmentIndex,
          wasSplit: start > 0 || end < items.length,
          nonFragmentable: false,
        },
      }, h);
      fragmentIndex++;
      start = end;
      if (start < items.length) this.startNewContentPage('Continuación de lista');
    }
    if (block.pageBreakAfter) this.forceNext = true;
  }

  placeBlock(block: DocumentBlock, section: DocumentSection, next: DocumentBlock | undefined): void {
    // Regla de la sección: cada Título 2 en página nueva (p. ej. un reto por página).
    if (block.blockType === 'HEADING_2' && this.used > 0 && this.sectionStructure(section).h2StartsPage) {
      this.startNewContentPage('Título 2 en página nueva (regla de la sección)');
      this.forceNext = false;
    }
    if (this.forceNext) {
      this.startNewContentPage('Salto pendiente (pageBreakAfter anterior)');
      this.forceNext = false;
    }

    const anchored = isBlockAnchoredBottomInSection(block, section);
    if (this.anchoredOnPage && !anchored && block.blockType !== 'PAGE_BREAK') {
      this.startNewContentPage('Tras bloque anclado al pie');
    }

    if (block.pageBreakBefore && this.used > 0) {
      this.startNewContentPage('pageBreakBefore en bloque');
    }

    if (this.shouldMoveHeadingWithNext(block, section, next)) {
      this.startNewContentPage('Heading keep-with-next');
    }

    if (block.blockType === 'PAGE_BREAK') {
      if (this.used > 0) this.startNewContentPage('PAGE_BREAK');
      else this.pages[this.currentIdx].debugNotes.push('PAGE_BREAK en cabecera de página');
      return;
    }

    if (block.blockType === 'CHAPTER_OPENING') {
      if (this.used > 0) this.startNewContentPage('CHAPTER_OPENING en página dedicada');
      const startOn = parseChapterOpeningContent(block.contentJson).startOn;
      if (startOn === 'left' || startOn === 'right') {
        this.ensureStartOnSide(startOn, startOn === 'left' ? 'apertura en página par' : 'apertura en página impar');
      }
      const h = Math.min(
        this.metrics.pageBodyHeightUnits,
        this.estimateBlockHeightForPlacement(block, section),
      );
      const placed: PlacedBlock = {
        block,
        estimatedUnits: h,
        fullPageComposition: true,
      };
      this.placePlacement(section, placed, h);
      this.startNewContentPage('Tras CHAPTER_OPENING');
      return;
    }

    if (block.blockType === 'TITLE_PAGE') {
      if (this.used > 0) this.startNewContentPage('TITLE_PAGE en página dedicada');
      const h = Math.min(
        this.metrics.pageBodyHeightUnits,
        this.estimateBlockHeightForPlacement(block, section),
      );
      this.placePlacement(section, { block, estimatedUnits: h, fullPageComposition: true }, h);
      this.startNewContentPage('Tras TITLE_PAGE');
      return;
    }

    if (block.blockType === 'IMAGE') {
      const img = parseImageBlockContent(block.contentJson);
      if (!img.fillPage && (section.sectionType === 'COVER' || section.sectionType === 'BACK_COVER')) {
        // Imagen de portada / contraportada: fondo a sangre de la página. No ocupa
        // sitio en el flujo; los textos de la sección se componen encima.
        const p = this.pages[this.currentIdx];
        if (p.placements.some(x => x.coverBackdrop)) this.startNewContentPage('Otra imagen de portada');
        this.placePlacement(section, { block, estimatedUnits: 0, coverBackdrop: true }, 0);
        return;
      }
      if (img.fillPage) {
        if (this.used > 0) this.startNewContentPage('IMAGE a página completa');
        const h = Math.min(
          this.metrics.pageBodyHeightUnits,
          this.estimateBlockHeightForPlacement(block, section),
        );
        this.placePlacement(section, {
          block,
          estimatedUnits: h,
          fullPageComposition: true,
        }, h);
        this.startNewContentPage('Tras IMAGE a página completa');
        return;
      }
    }

    if (block.blockType === 'PARAGRAPH' && !anchored) {
      this.placeParagraphFlow(block, section);
      return;
    }

    if (block.blockType === 'LIST' && !anchored) {
      this.placeListFlow(block, section);
      return;
    }

    if (block.blockType === 'CODE' && !anchored) {
      this.placeCodeFlow(block, section);
      return;
    }

    if (block.blockType === 'CALLOUT' && !anchored) {
      const m = this.calloutMetrics(block, section);
      this.placePartedFlow(block, section, m, 'calloutRange', 1, { codeFontPt: m.codeFontPt });
      return;
    }

    if (block.blockType === 'TABLE' && !anchored) {
      // Las tablas largas se parten aunque quepan en una página vacía: es lo normal en un
      // libro técnico (la cabecera se repite). Las que caben en lo que queda, van enteras.
      const m = this.tableMetrics(block, section);
      const keepWhole = m.total <= 6;
      this.placePartedFlow(block, section, m, 'tableRange', 2, {}, !keepWhole);
      return;
    }

    let h = this.estimateBlockHeightForPlacement(block, section);
    let imageBox = block.blockType === 'IMAGE' ? this.imageLayoutFor(block).box : undefined;

    // Imagen que casi cabe: reducirla un poco antes que dejar media página vacía.
    if (block.blockType === 'IMAGE' && imageBox && h > this.availableForPlacement() && this.used > 0) {
      const fitted = this.imageLayoutFor(block, this.availableForPlacement());
      if (fitted.box.heightMm >= imageBox.heightMm * IMAGE_MIN_SHRINK_TO_FIT && fitted.units <= this.availableForPlacement()) {
        h = fitted.units;
        imageBox = fitted.box;
        this.pages[this.currentIdx].debugNotes.push('Imagen reducida para caber en la página');
      }
    }

    if (block.keepTogether && next) {
      const combined = h + this.blockGap + this.estimateBlockHeightForPlacement(next, section);
      if (combined > this.availableForPlacement()) {
        this.startNewContentPage('keepTogether con el bloque siguiente');
      }
    }

    if (this.shouldPreferFreshPageForSpecialBlock(block, section, h)) {
      this.startNewContentPage(`Mejor acomodo visual de ${block.blockType}`);
    }

    if (h > this.availableForPlacement()) {
      if (this.used > 0) {
        this.startNewContentPage(
          h > this.metrics.pageBodyHeightUnits ? 'Bloque más alto que una página' : 'Desborde vertical',
        );
      }
      h = this.estimateBlockHeightForPlacement(block, section);
      if (block.blockType === 'IMAGE') imageBox = this.imageLayoutFor(block).box;
    }

    const placed: PlacedBlock = {
      block,
      estimatedUnits: h,
      imageBox,
      ...(anchored ? { anchorBottom: true } : {}),
      debugMeta: {
        fragmented: false,
        keepTogetherApplied: block.keepTogether,
        keepWithNextApplied: block.blockType === 'HEADING_1' || block.blockType === 'HEADING_2'
          ? this.pages[this.currentIdx].debugNotes.includes('Heading keep-with-next')
          : false,
        movedToNextPage: this.pages[this.currentIdx].debugNotes.some(note =>
          note.includes('keepTogether') || note.includes('Heading keep-with-next') || note.includes(`Mejor acomodo visual de ${block.blockType}`),
        ),
        nonFragmentable: true,
      },
    };
    this.placePlacement(section, placed, h);
    if (anchored) {
      this.anchoredOnPage = true;
      this.pages[this.currentIdx].debugNotes.push(`${block.blockType} anclado al pie`);
    }

    if (block.pageBreakAfter) {
      this.forceNext = true;
    }
  }

  finalize(): void {
    for (let i = 0; i < this.pages.length; i++) {
      const p = this.pages[i];
      p.internalIndex      = i;
      p.visualPageNumber   = i + 1;
      p.physicalPageNumber = i + 1;
      p.side               = pageSpreadSide(i);
      p.layoutMeta.bodyHeightUnits = this.metrics.pageBodyHeightUnits;
      const n = p.placements.length;
      const sumU = p.placements.reduce((s, x) => s + x.estimatedUnits, 0);
      p.layoutMeta.usedContentUnits = sumU + (n > 0 ? (n - 1) * this.blockGap : 0);
    }
  }
}

function applyEditorialMetadata(
  pages: RenderedPage[],
  snapshot: BookLayoutSnapshot,
  sections: DocumentSection[],
): void {
  const editorialFrames = buildEditorialFrames({
    pages,
    sections,
    bookTitle: snapshot.bookTitle,
    settings: snapshot.layoutSettings,
  });
  pages.forEach((page, index) => {
    const frame = editorialFrames[index];
    page.editorial = frame;
    page.editorialPageNumber = frame.editorialOrdinal;
    page.editorialPageLabel = frame.editorialLabel;
  });
}

function paginateBookPass(
  snapshot: BookLayoutSnapshot,
  sections: DocumentSection[],
  tocEntries: TocEntry[],
  tocConfig: TocConfig,
  engineMetrics: LayoutEngineMetrics,
  textMeasurement: LayoutTextMeasurementAdapter | null,
): RenderedPage[] {
  const pag = new Paginator(
    snapshot.bookId,
    engineMetrics,
    snapshot.layoutSettings,
    resolveBookStyles(snapshot.layoutSettings),
    textMeasurement,
    snapshot.assetDimensionsById ?? {},
  );

  const typography = parseTypographyConfig(snapshot.layoutSettings.typographyConfigJson);
  let first = true;
  for (let si = 0; si < sections.length; si++) {
    const section = sections[si]!;
    const blocks = [...(snapshot.blocksBySectionId[section.id] ?? [])].sort(
      (a, b) => a.orderIndex - b.orderIndex,
    );
    pag.beginSection(section, first, blocks[0]);
    first = false;
    pag.setParagraphTreatments(paragraphTreatments(
      blocks,
      section.sectionType,
      snapshot.layoutSettings.firstLineIndent,
      typography,
      b => resolveEffectiveBookStyleForBlock(snapshot.layoutSettings, { sectionType: section.sectionType }, b)?.textAlign ?? 'justify',
    ));

    if (section.sectionType === 'PART') {
      pag.placePart(section, partPageData(section, blocks, sections.slice(si + 1)));
      continue;
    }

    const autoInsertTocAtSectionStart =
      section.sectionType === 'TOC' && !blocks.some(block => blockContainsTocMarker(block.contentText));

    if (autoInsertTocAtSectionStart) {
      pag.placeToc(section, tocEntries, tocConfig);
    }

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const next  = blocks[i + 1];
      if (section.sectionType === 'TOC' && blockContainsTocMarker(block.contentText)) {
        pag.placeToc(section, tocEntries, tocConfig);
        continue;
      }
      pag.placeBlock(block, section, next);
    }
  }

  pag.finalize();
  applyEditorialMetadata(pag.pages, snapshot, sections);
  return pag.pages;
}

/** Datos de la página de Parte: etiqueta, título, subtítulo y capítulos hasta la siguiente Parte. */
export function partPageData(section: DocumentSection, blocks: DocumentBlock[], following: DocumentSection[]): PartPageData {
  const { label, name } = sectionLabelParts(section);
  const st = parseSectionStructure(section.settingsJson);
  const firstText = blocks.find(b => (b.blockType === 'CENTERED_PHRASE' || b.blockType === 'PARAGRAPH') && b.contentText.trim());
  const chapters: PartPageData['chapters'] = [];
  for (const s of following) {
    if (s.sectionType === 'PART') break;
    if (!s.includeInToc || !s.title.trim()) continue;
    chapters.push(sectionLabelParts(s));
  }
  return { label, title: name, subtitle: st.subtitle || (firstText ? inlinePlainText(firstText.contentText.trim()) : ''), chapters };
}

function tocEntriesSignature(entries: TocEntry[]): string {
  return entries.map(entry => `${entry.targetBlockId ?? entry.targetSectionId}:${entry.pageNumberVisible ?? ''}:${entry.label}`).join('|');
}

/**
 * Construye el layout paginado completo del libro.
 */
export function buildPaginatedLayout(
  snapshot: BookLayoutSnapshot,
  options: BuildPaginatedLayoutOptions = {},
): PaginatedBookResult {
  // «Día {n}» → Día 1, Día 2… antes de medir (medición y render ven el mismo texto).
  snapshot = {
    ...snapshot,
    blocksBySectionId: applyFigureNumbering(
      snapshot.sections,
      applyBadgeNumbering(snapshot.sections, snapshot.blocksBySectionId),
      parseComponentsConfig(snapshot.layoutSettings.componentsConfigJson),
    ),
  };
  if (snapshot.layoutSettings.hyphenate) {
    // Copia con guiones blandos en el texto corrido: medición y render parten igual.
    const blocksBySectionId: BookLayoutSnapshot['blocksBySectionId'] = {};
    for (const [sid, list] of Object.entries(snapshot.blocksBySectionId)) {
      blocksBySectionId[sid] = list.map(hyphenateBlock);
    }
    snapshot = { ...snapshot, blocksBySectionId };
  }
  const sections = [...snapshot.sections].sort((a, b) => a.orderIndex - b.orderIndex);
  const tocConfig = resolveTocConfig(snapshot.layoutSettings.tocConfigJson);
  const engineMetrics = options.engineMetrics ?? computeLayoutEngineMetrics(snapshot.layoutSettings);

  // El índice necesita los números de página y los números dependen del alto del
  // índice: se pagina hasta que las entradas no cambian. La primera pasada ya reserva
  // el índice con todas sus entradas (sin número), así suele bastar con dos pasadas.
  const tocBlocks = snapshot.blocksBySectionId;
  let tocEntries: TocEntry[] = buildTocEntries({ sections, pages: [], blocksBySectionId: tocBlocks, config: tocConfig });
  let pages: RenderedPage[] = [];
  let lastSignature = tocEntriesSignature(tocEntries);
  let converged = false;

  for (let pass = 0; pass < 4; pass++) {
    pages = paginateBookPass(snapshot, sections, tocEntries, tocConfig, engineMetrics, options.textMeasurement ?? null);
    const nextEntries = buildTocEntries({ sections, pages, blocksBySectionId: tocBlocks, config: tocConfig });
    const signature = tocEntriesSignature(nextEntries);
    tocEntries = nextEntries;
    if (signature === lastSignature) {
      // Las páginas de esta pasada ya se compusieron con estas mismas entradas.
      converged = true;
      break;
    }
    lastSignature = signature;
  }

  if (!converged) {
    pages = paginateBookPass(snapshot, sections, tocEntries, tocConfig, engineMetrics, options.textMeasurement ?? null);
  }

  return {
    bookId: snapshot.bookId,
    pages,
    tocEntries,
    pageBodyHeightUnits: engineMetrics.pageBodyHeightUnits,
    pageBodyWidthUnits:  engineMetrics.pageBodyWidthUnits,
    layoutSettings:      snapshot.layoutSettings,
    engineMetrics,
  };
}
