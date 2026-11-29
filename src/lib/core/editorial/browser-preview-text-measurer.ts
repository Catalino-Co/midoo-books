import type { DocumentBlock } from '$lib/core/domain/block';
import type { BookStyleDefinition } from './book-styles';
import type {
  LayoutEngineMetrics,
} from './page-layout-model';
import type {
  LayoutTextMeasurementAdapter,
  MeasuredParagraphSplit,
  MeasuredTextBlock,
} from './page-layout-engine';
import {
  DEFAULT_BOOK_FONT_STACK,
  imageCaptionCss,
  textBlockCss,
  textBlockInnerHtml,
  textBlockTag,
} from './block-render-css';
import { breakCutCandidates, materializeTrailingSoftHyphenInline } from './hyphenation';
import { hasInlineMarkup, inlinePlainText, renderInlineHtml, sliceInline } from './inline-markdown';

const PT_TO_PX = 96 / 72;
/** Sin holgura: el medidor usa el mismo CSS y ancho que el render. */
const SPLIT_FIT_TOLERANCE_PX = 0;
/** Umbral para agrupar rectángulos en la misma línea visual (subpíxeles / zoom). */
const LINE_TOP_EPSILON_PX = 1;

// ─── Caché de mediciones ─────────────────────────────────────────────────────
//
// Medir en el DOM es lo más caro de la paginación (≈ 60 % del tiempo en un libro de
// 600+ páginas) y el motor pagina varias veces (el índice necesita los números de
// página). Mismo texto + mismo estilo + misma caja → misma medida. La caché vive a
// nivel de módulo y se separa por «entorno de medida» (ancho de caja, fuente base y
// fuentes cargadas), así también sirve entre paginaciones sucesivas de la vista previa.

const MAX_CACHE_ENTRIES = 60_000;
const cachesByEnv = new Map<string, Map<string, unknown>>();
const styleKeys = new WeakMap<object, string>();

function styleKey(style: BookStyleDefinition): string {
  let k = styleKeys.get(style);
  if (!k) {
    k = JSON.stringify(style);
    styleKeys.set(style, k);
  }
  return k;
}

/** Fuentes cargadas en el documento: si cambian, las medidas anteriores no valen. */
function loadedFontsSignature(): string {
  if (typeof document === 'undefined' || !document.fonts) return '';
  const out: string[] = [];
  document.fonts.forEach(f => {
    if (f.status === 'loaded') out.push(`${f.family}/${f.weight}/${f.style}/${f.unicodeRange}`);
  });
  return out.sort().join('|');
}

function cacheForEnv(env: string): Map<string, unknown> {
  let c = cachesByEnv.get(env);
  if (!c) {
    // Solo se guarda el entorno más reciente y uno anterior (cambio de formato y vuelta).
    if (cachesByEnv.size >= 2) cachesByEnv.delete(cachesByEnv.keys().next().value!);
    c = new Map();
    cachesByEnv.set(env, c);
  }
  return c;
}

/** Vacía la caché de mediciones (pruebas o cambios de fuentes fuera del flujo normal). */
export function clearMeasurementCache(): void {
  cachesByEnv.clear();
}

/** Mismo contenido que pinta BookPage: Markdown en línea → HTML (o texto si no hay marcas). */
function setInlineContent(el: HTMLElement, text: string, style?: BookStyleDefinition, continued = false): void {
  // Versalitas del arranque de capítulo: el mismo HTML que pinta BookPage.
  if (style?.leadSmallCaps && !continued) el.innerHTML = textBlockInnerHtml(text, style, continued);
  // Siempre el mismo HTML que pinta BookPage (incluye las rayas pegadas a su palabra).
  else if (hasInlineMarkup(text) || text.includes('—')) el.innerHTML = renderInlineHtml(text);
  else el.textContent = text;
}

function lineHeightPx(style: BookStyleDefinition): number {
  return Math.max(1, style.fontSize * PT_TO_PX * style.lineHeight);
}

export class BrowserPreviewTextMeasurer implements LayoutTextMeasurementAdapter {
  private readonly host: HTMLDivElement;
  private readonly bodyWidthPx: number;
  private readonly cache: Map<string, unknown>;
  /** Aciertos y fallos de la caché (diagnóstico y pruebas). */
  readonly cacheStats = { hits: 0, misses: 0 };

  private memo<T>(key: string, compute: () => T): T {
    if (this.cache.has(key)) {
      this.cacheStats.hits++;
      return this.cache.get(key) as T;
    }
    this.cacheStats.misses++;
    const value = compute();
    if (this.cache.size >= MAX_CACHE_ENTRIES) this.cache.clear();
    this.cache.set(key, value);
    return value;
  }

  /**
   * @param metrics         métricas del motor; si traen `contentWidthMm` el ancho de
   *                        medición es exactamente el de la caja de texto en mm.
   * @param baseFontFamily  familia base del libro (la heredan estilos con fontFamily null),
   *                        igual que en BookPage.svelte.
   */
  constructor(metrics: LayoutEngineMetrics, baseFontFamily: string = DEFAULT_BOOK_FONT_STACK) {
    this.bodyWidthPx = Math.max(60, metrics.pageBodyWidthUnits);
    this.host = document.createElement('div');
    this.host.setAttribute('aria-hidden', 'true');
    this.host.style.position = 'fixed';
    this.host.style.left = '-10000px';
    this.host.style.top = '0';
    this.host.style.width = metrics.contentWidthMm != null
      ? `${metrics.contentWidthMm}mm`
      : `${this.bodyWidthPx}px`;
    this.host.style.fontFamily = baseFontFamily;
    this.host.style.color = '#111';
    this.host.style.visibility = 'hidden';
    this.host.style.pointerEvents = 'none';
    this.host.style.contain = 'layout style paint';
    this.host.style.zIndex = '-1';
    document.body.appendChild(this.host);
    this.cache = cacheForEnv(`${this.host.style.width}|${baseFontFamily}|${loadedFontsSignature()}`);
  }

  dispose(): void {
    this.host.remove();
  }

  measureTextBlock(input: {
    blockType: DocumentBlock['blockType'];
    text: string;
    style: BookStyleDefinition;
    continuedFromPreviousPage?: boolean;
    continuesOnNextPage?: boolean;
  }): MeasuredTextBlock {
    const key = `t|${input.blockType}|${input.continuedFromPreviousPage ? 1 : 0}${input.continuesOnNextPage ? 1 : 0}|${styleKey(input.style)}|${input.text}`;
    return this.memo(key, () => this.measureTextBlockUncached(input));
  }

  private measureTextBlockUncached(input: {
    blockType: DocumentBlock['blockType'];
    text: string;
    style: BookStyleDefinition;
    continuedFromPreviousPage?: boolean;
    continuesOnNextPage?: boolean;
  }): MeasuredTextBlock {
    const measured = this.measureElement(
      input.blockType,
      input.text,
      input.style,
      input.continuedFromPreviousPage ?? false,
      input.continuesOnNextPage ?? false,
    );
    return {
      totalUnits: Math.ceil(measured.totalHeightPx),
      lineCount: measured.lineCount,
    };
  }

  splitParagraph(input: {
    text: string;
    style: BookStyleDefinition;
    availableUnits: number;
    continuedFromPreviousPage: boolean;
    minLinesAtPageBottom: number;
    minLinesAtPageTop: number;
  }): MeasuredParagraphSplit | null {
    const key = `s|${input.availableUnits}|${input.continuedFromPreviousPage ? 1 : 0}|${input.minLinesAtPageBottom}|${input.minLinesAtPageTop}|${styleKey(input.style)}|${input.text}`;
    return this.memo(key, () => this.splitParagraphUncached(input));
  }

  private splitParagraphUncached(input: {
    text: string;
    style: BookStyleDefinition;
    availableUnits: number;
    continuedFromPreviousPage: boolean;
    minLinesAtPageBottom: number;
    minLinesAtPageTop: number;
  }): MeasuredParagraphSplit | null {
    const normalized = input.text.replace(/\r\n/g, '\n').trim();
    if (!normalized) return null;

    const byLines = this.splitParagraphByDomLines({
      text: normalized,
      style: input.style,
      availableUnits: input.availableUnits,
      continuedFromPreviousPage: input.continuedFromPreviousPage,
      minLinesAtPageBottom: input.minLinesAtPageBottom,
      minLinesAtPageTop: input.minLinesAtPageTop,
    });
    if (byLines) return byLines;

    return this.splitParagraphByWords({
      ...input,
      text: normalized,
    });
  }

  /**
   * Salto de página tipo procesador de texto: primero se parte en líneas visuales reales
   * (misma caja y estilos que el preview), luego se elige cuántas líneas caben en la altura disponible.
   */
  private splitParagraphByDomLines(input: {
    text: string;
    style: BookStyleDefinition;
    availableUnits: number;
    continuedFromPreviousPage: boolean;
    minLinesAtPageBottom: number;
    minLinesAtPageTop: number;
  }): MeasuredParagraphSplit | null {
    // `source` es Markdown en línea; los índices de renglón se calculan sobre el texto
    // visible (`text`) y los trozos se vuelven a Markdown equilibrado con sliceInline.
    const source = input.text;
    const text = inlinePlainText(source);
    if (text.length < 2) return null;

    const element = this.appendParagraphMeasureElement(
      source,
      input.style,
      input.continuedFromPreviousPage,
      true,
    );
    const lineStarts = this.getVisualLineStartIndices(element, text);
    const lineCount = lineStarts.length;
    if (lineCount <= 1) return null;
    if (lineCount <= input.minLinesAtPageBottom + input.minLinesAtPageTop) return null;

    const maxKByOrphan = lineCount - input.minLinesAtPageTop;
    if (maxKByOrphan < 1) return null;

    let lo = input.minLinesAtPageBottom;
    let hi = Math.min(maxKByOrphan, lineCount - 1);
    if (lo > hi) return null;

    let bestK = 0;
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const cut = mid < lineCount ? lineStarts[mid]! : text.length;
      const firstText = sliceInline(source, 0, cut);
      const firstMeasure = this.measureElement(
        'PARAGRAPH',
        firstText,
        input.style,
        input.continuedFromPreviousPage,
        true,
      );
      if (firstMeasure.totalHeightPx <= input.availableUnits + SPLIT_FIT_TOLERANCE_PX) {
        bestK = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (bestK < input.minLinesAtPageBottom) return null;

    let k = bestK;
    let cut = k < lineCount ? lineStarts[k]! : text.length;
    let widowOrphanAdjusted = false;
    const restLines = lineCount - k;
    if (restLines > 0 && restLines < input.minLinesAtPageTop) {
      k = lineCount - input.minLinesAtPageTop;
      if (k < input.minLinesAtPageBottom) return null;
      cut = k < lineCount ? lineStarts[k]! : text.length;
      widowOrphanAdjusted = true;
    }

    // El corte debe caer en un espacio o en un guion blando: si el índice del DOM quedó
    // en mitad de una sílaba, se ajusta al corte válido más cercano (hyphenation.ts).
    for (const candidate of breakCutCandidates(text, cut)) {
      // Corte en mitad de palabra (guion blando): el guion debe verse al pie de página.
      const firstText = materializeTrailingSoftHyphenInline(sliceInline(source, 0, candidate).replace(/\s+$/u, ''));
      const restText = sliceInline(source, candidate).replace(/^\s+/u, '');
      if (!restText || !firstText) continue;

      const firstMeasure = this.measureElement(
        'PARAGRAPH',
        firstText,
        input.style,
        input.continuedFromPreviousPage,
        true,
      );
      if (firstMeasure.totalHeightPx > input.availableUnits + SPLIT_FIT_TOLERANCE_PX) continue;
      if (firstMeasure.lineCount < input.minLinesAtPageBottom) continue;

      const restMeasure = this.measureElement(
        'PARAGRAPH',
        restText,
        input.style,
        true,
        false,
      );
      if (restMeasure.lineCount < input.minLinesAtPageTop) continue;

      return {
        first: firstText,
        rest: restText,
        measuredUnits: Math.ceil(firstMeasure.totalHeightPx),
        fragmentLineCount: firstMeasure.lineCount,
        widowOrphanAdjusted: widowOrphanAdjusted || candidate !== cut,
      };
    }
    return null;
  }

  /** Respaldo estable (palabras) si el DOM no expone líneas de forma fiable. */
  private splitParagraphByWords(input: {
    text: string;
    style: BookStyleDefinition;
    availableUnits: number;
    continuedFromPreviousPage: boolean;
    minLinesAtPageBottom: number;
    minLinesAtPageTop: number;
  }): MeasuredParagraphSplit | null {
    // Cortes posibles: después de cada espacio del texto visible (las marcas de
    // formato no cuentan; los trozos salen equilibrados con sliceInline).
    const source = input.text;
    const plain = inlinePlainText(source);
    const cuts: number[] = [];
    for (let i = 1; i < plain.length; i++) {
      if (/\s/u.test(plain[i - 1]!) && !/\s/u.test(plain[i]!)) cuts.push(i);
    }
    if (cuts.length < 1) return null;
    const piece = (n: number) => sliceInline(source, 0, cuts[n - 1]!).replace(/\s+$/u, '');
    const restOf = (n: number) => sliceInline(source, cuts[n - 1]!);

    let lo = 1;
    let hi = cuts.length;
    let bestFit = 0;

    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const fragmentMeasure = this.measureElement(
        'PARAGRAPH',
        piece(mid),
        input.style,
        input.continuedFromPreviousPage,
        true,
      );
      if (fragmentMeasure.totalHeightPx <= input.availableUnits + SPLIT_FIT_TOLERANCE_PX) {
        bestFit = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    if (bestFit <= 0) return null;
    for (let candidate = bestFit; candidate >= 1; candidate--) {
      const firstText = piece(candidate);
      const restText = restOf(candidate);
      if (!restText.trim() || !firstText) continue;

      const firstMeasure = this.measureElement(
        'PARAGRAPH',
        firstText,
        input.style,
        input.continuedFromPreviousPage,
        true,
      );
      if (firstMeasure.totalHeightPx > input.availableUnits + SPLIT_FIT_TOLERANCE_PX) continue;
      if (firstMeasure.lineCount < input.minLinesAtPageBottom) continue;

      const restMeasure = this.measureElement(
        'PARAGRAPH',
        restText,
        input.style,
        true,
        false,
      );
      if (restMeasure.lineCount < input.minLinesAtPageTop) continue;

      return {
        first: firstText,
        rest: restText,
        measuredUnits: Math.ceil(firstMeasure.totalHeightPx),
        fragmentLineCount: firstMeasure.lineCount,
        widowOrphanAdjusted: candidate !== bestFit,
      };
    }

    return null;
  }

  /**
   * Índices UTF-16 de inicio de cada línea visual (alineado con el ajuste del navegador en esta caja).
   */
  private getVisualLineStartIndices(element: HTMLElement, text: string): number[] {
    // Recorre todos los nodos de texto (negrita, cursiva y código son elementos
    // aparte) con un índice global sobre el texto visible.
    const nodes: Text[] = [];
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);
    if (nodes.length === 0) return [0];
    const joined = nodes.map(n => n.data).join('');
    if (joined.length === 0) return [0];
    if (joined !== text) {
      return [0];
    }

    const range = document.createRange();
    const starts: number[] = [0];
    let lineBaselineTop = Number.POSITIVE_INFINITY;
    let global = 0;

    for (const node of nodes) {
      const data = node.data;
      for (let i = 0; i < data.length; i++, global++) {
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rects = range.getClientRects();
        if (!rects.length) continue;
        const top = rects[0]!.top;
        if (global === 0) {
          lineBaselineTop = top;
          continue;
        }
        if (top > lineBaselineTop + LINE_TOP_EPSILON_PX) {
          starts.push(global);
          lineBaselineTop = top;
        }
      }
    }

    return starts;
  }

  private appendParagraphMeasureElement(
    text: string,
    style: BookStyleDefinition,
    continuedFromPreviousPage: boolean,
    continuesOnNextPage: boolean,
  ): HTMLElement {
    this.host.innerHTML = '';
    const element = document.createElement('p');
    setInlineContent(element, text, style, continuedFromPreviousPage);
    element.style.cssText = textBlockCss('PARAGRAPH', style, {
      continuedFromPreviousPage,
      continuesOnNextPage,
    });
    // Los márgenes se suman aparte (measureElement); aquí solo interesan las líneas.
    element.style.marginTop = '0';
    element.style.marginBottom = '0';
    this.host.appendChild(element);
    void element.offsetHeight;
    return element;
  }

  private measureElement(
    blockType: DocumentBlock['blockType'],
    text: string,
    style: BookStyleDefinition,
    continuedFromPreviousPage: boolean,
    continuesOnNextPage: boolean,
  ): {
    totalHeightPx: number;
    lineCount: number;
  } {
    this.host.innerHTML = '';

    // Envoltorio flow-root, igual que en BookPage.svelte: los márgenes del bloque
    // quedan dentro de su caja y no colapsan con los vecinos → alturas sumables.
    const wrapper = document.createElement('div');
    wrapper.style.display = 'flow-root';
    const element = document.createElement(this.tagNameForBlock(blockType));
    setInlineContent(element, text, style, continuedFromPreviousPage);
    element.style.cssText = textBlockCss(blockType, style, {
      continuedFromPreviousPage,
      continuesOnNextPage,
    });
    wrapper.appendChild(element);
    this.host.appendChild(wrapper);
    void wrapper.offsetHeight;

    const totalHeightPx = wrapper.getBoundingClientRect().height;
    const cs = getComputedStyle(element);
    const verticalPaddingPx = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    const contentHeight = element.getBoundingClientRect().height;

    const lineCount = Math.max(
      1,
      Math.round((contentHeight - verticalPaddingPx) / Math.max(1, lineHeightPx(style))),
    );

    return {
      totalHeightPx,
      lineCount,
    };
  }

  /** Alto (px) de un pie de imagen con el CSS compartido. */
  measureCaption(text: string, css: string = imageCaptionCss()): number {
    return this.memo(`c|${css}|${text}`, () => this.measureCaptionUncached(text, css));
  }

  private measureCaptionUncached(text: string, css: string): number {
    this.host.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.style.display = 'flow-root';
    const el = document.createElement('figcaption');
    el.textContent = text;
    el.style.cssText = css;
    wrapper.appendChild(el);
    this.host.appendChild(wrapper);
    return Math.ceil(wrapper.getBoundingClientRect().height);
  }

  /**
   * Alto (px) de un bloque compuesto (Etiqueta, Cita bíblica): el mismo HTML que
   * BookPage pinta con {@html}, dentro del mismo envoltorio flow-root.
   */
  measureHtml(html: string): number {
    return this.memo(`h|${html}`, () => this.measureHtmlUncached(html));
  }

  /** Alto total y alto de cada elemento `selector` (renglones de código), en px. */
  measureHtmlParts(html: string, selector: string): { total: number; parts: number[] } {
    return this.memo(`p|${selector}|${html}`, () => {
      this.host.innerHTML = '';
      const wrapper = document.createElement('div');
      wrapper.style.display = 'flow-root';
      wrapper.innerHTML = html;
      this.host.appendChild(wrapper);
      const total = wrapper.getBoundingClientRect().height;
      const parts = Array.from(wrapper.querySelectorAll<HTMLElement>(selector)).map(el => el.getBoundingClientRect().height);
      return { total, parts };
    });
  }

  private measureHtmlUncached(html: string): number {
    this.host.innerHTML = '';
    const wrapper = document.createElement('div');
    wrapper.style.display = 'flow-root';
    wrapper.innerHTML = html;
    this.host.appendChild(wrapper);
    return Math.ceil(wrapper.getBoundingClientRect().height);
  }

  private tagNameForBlock(blockType: DocumentBlock['blockType']): ReturnType<typeof textBlockTag> {
    return textBlockTag(blockType);
  }
}
