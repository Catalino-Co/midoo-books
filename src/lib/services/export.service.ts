/**
 * src/lib/services/export.service.ts
 *
 * Servicio de exportación de libros.
 *
 * Exports:
 *   buildBookExportData — Agrega todo el contenido necesario para exportar
 *   exportMarkdown      — Genera y guarda un archivo Markdown
 *   exportEpub          — Genera y guarda un archivo EPUB 3
 *   exportDocx          — Genera y guarda un archivo DOCX
 *   exportPdf           — Genera y guarda un PDF via printToPDF (Electron)
 *   createExportJob / updateExportJob / listExportJobs — CRUD de historial
 */

import { getPlatformAdapter } from '$lib/persistence';
import type { BookProject }    from '$lib/core/domain/book';
import type { LayoutSettings } from '$lib/core/domain/layout';
import type { DocumentSection } from '$lib/core/domain/section';
import type { DocumentBlock }  from '$lib/core/domain/block';
import type { Asset }          from '$lib/core/domain/asset';
import type { ExportJob, ExportType, CreateExportJobInput, UpdateExportJobInput } from '$lib/core/domain/export';
import { bookToMarkdown }      from '$lib/core/editorial/blocks-to-markdown';
import { resolveBookStyles, resolveEffectiveBookStyleForBlock } from '$lib/core/editorial/book-styles';
import { paragraphTreatments, wrapLeadingWords, type ParagraphTreatment } from '$lib/core/editorial/paragraph-typography';
import { parseTypographyConfig } from '$lib/core/editorial/typography-config';
import { epubBodyClass, epubDesignCss, epubMatter, epubSectionType } from '$lib/core/editorial/epub-design';
import { epubIdentifier, epubMetadataLines } from '$lib/core/editorial/epub-metadata';
import { coversAvailable, renderCoverJpeg } from '$lib/services/covers.service';
import { parsePublicationMetadata } from '$lib/core/editorial/publication-metadata';
import { bookBaseFontFamily }  from '$lib/core/editorial/block-render-css';
import { resolveBlockColor }   from '$lib/core/editorial/block-layout';
import { pageDimensionsMm }    from '$lib/core/editorial/document-page-geometry';
import { parseSeparatorContent, separatorAccentColor, separatorAccentOf, separatorTextGlyph } from '$lib/core/editorial/separator-content';
import { applyBadgeNumbering, parseBadgeContent, parseVerseContent } from '$lib/core/editorial/composite-blocks';
import { inlinePlainText, parseInline, renderInlineHtml, safeHref, sliceInline } from '$lib/core/editorial/inline-markdown';
import { listMarkerText, listToNestedHtml, parseListMarkdown } from '$lib/core/editorial/list-model';
import { parseCodeConfig, parseCodeContent, type CodeConfig } from '$lib/core/editorial/code-content';
import { codeLinesHtml } from '$lib/core/editorial/code-html';
import { calloutStyleFor, parseComponentsConfig, type ComponentsConfig } from '$lib/core/editorial/components-config';
import { parseCalloutBody, parseCalloutContent, type CalloutPart } from '$lib/core/editorial/callout-html';
import { parseTableContent, parseTableMarkdown } from '$lib/core/editorial/table-html';
import { parseImageBlockContent } from '$lib/core/editorial/image-block-content';
import { parseTitlePageContent } from '$lib/core/editorial/title-page-content';
import { applyFigureNumbering } from '$lib/core/editorial/figure-numbering';
import { parseSectionStructure, sectionLabelParts, splitTitleParts } from '$lib/core/editorial/section-structure';
import { parseTocConfig, type TocConfig } from '$lib/core/editorial/toc-model';

// ─── Tipo agregado ────────────────────────────────────────────────────────────

export interface BookExportData {
  book: BookProject;
  layout: LayoutSettings;
  sections: DocumentSection[];
  blocksBySectionId: Record<string, DocumentBlock[]>;
  assets: Asset[];
}

/** Lo que una sección del EPUB necesita además de sus bloques. */
interface EpubSectionContext {
  /** Sangría y versalitas por id de párrafo. */
  treatments: Map<string, ParagraphTreatment>;
  /** Índice enlazado para la sección TOC (vacío en las demás). */
  tocHtml: string;
  /** Idioma del libro (lang / xml:lang). */
  lang?: string;
}

// ─── Carga de datos ───────────────────────────────────────────────────────────

export async function buildBookExportData(bookId: string): Promise<BookExportData> {
  const api = getPlatformAdapter();
  const [book, layout, sections, assets] = await Promise.all([
    api.getBookById(bookId),
    api.getLayoutSettingsByBookId(bookId),
    api.listSectionsByBook(bookId),
    api.listAssetsByBook(bookId),
  ]);

  if (!book) throw new Error(`Libro ${bookId} no encontrado.`);

  const blocksBySectionId: Record<string, DocumentBlock[]> = {};
  await Promise.all(
    sections.map(async s => {
      blocksBySectionId[s.id] = await api.listBlocksBySection(s.id);
    }),
  );

  // «Día {n}» → Día 1, Día 2… igual que en la vista previa.
  const numbered = applyFigureNumbering(sections, applyBadgeNumbering(sections, blocksBySectionId), parseComponentsConfig(layout.componentsConfigJson));
  return { book, layout, sections, blocksBySectionId: numbered, assets };
}

// ─── CRUD de jobs ─────────────────────────────────────────────────────────────

export function createExportJob(input: CreateExportJobInput): Promise<ExportJob> {
  return getPlatformAdapter().createExportJob(input);
}

export function updateExportJob(id: string, updates: UpdateExportJobInput): Promise<ExportJob | null> {
  return getPlatformAdapter().updateExportJob(id, updates);
}

export function listExportJobs(bookId: string, limit = 10): Promise<ExportJob[]> {
  return getPlatformAdapter().listExportJobsByBook(bookId, limit);
}

export function clearExportHistory(bookId: string): Promise<void> {
  return getPlatformAdapter().clearExportHistory(bookId);
}

// ─── Markdown ─────────────────────────────────────────────────────────────────

export async function exportMarkdown(
  bookId: string,
  opts: { singleFile: boolean } = { singleFile: true },
): Promise<{ success: boolean; path?: string; canceled?: boolean }> {
  const api = getPlatformAdapter();
  const data = await buildBookExportData(bookId);
  const result = bookToMarkdown(data.book, data.sections, data.blocksBySectionId);

  const safeTitle = data.book.title.replace(/[/\\?%*:|"<>]/g, '-');
  const content = opts.singleFile ? result.singleFile : result.singleFile;

  const buf = new TextEncoder().encode(content);

  return api.saveExportFile(
    buf as unknown as Buffer,
    `${safeTitle}.md`,
    [{ name: 'Markdown', extensions: ['md'] }],
  );
}

// ─── EPUB ─────────────────────────────────────────────────────────────────────

interface EpubImageEntry {
  assetId: string;
  mimeType: string;
  storagePath: string;
}

function blockImageAssets(
  sections: DocumentSection[],
  blocksBySectionId: Record<string, DocumentBlock[]>,
  assets: Asset[],
): EpubImageEntry[] {
  const assetMap = new Map(assets.map(a => [a.id, a]));
  const seen = new Set<string>();
  const result: EpubImageEntry[] = [];

  for (const s of sections) {
    for (const b of blocksBySectionId[s.id] ?? []) {
      if (b.blockType !== 'IMAGE' && b.blockType !== 'CHAPTER_OPENING') continue;
      let parsed: { assetId?: string } = {};
      try { parsed = JSON.parse(b.contentJson ?? '{}'); } catch { /* noop */ }
      const id = parsed.assetId;
      if (!id || seen.has(id)) continue;
      const asset = assetMap.get(id as Asset['id']);
      if (!asset) continue;
      seen.add(id);
      const ext = asset.storagePath.split('.').pop()?.toLowerCase() ?? 'jpg';
      const mimeType =
        ext === 'png'  ? 'image/png' :
        ext === 'gif'  ? 'image/gif' :
        ext === 'webp' ? 'image/webp' :
        ext === 'svg'  ? 'image/svg+xml' :
        'image/jpeg';
      result.push({ assetId: id, mimeType, storagePath: asset.storagePath });
    }
  }
  return result;
}

function blocksToXhtml(
  section: DocumentSection,
  blocks: DocumentBlock[],
  sectionIndex: number,
  /** assetId → filename (e.g. "abc123.jpg") usado en ../images/ */
  assetFilenames: Map<string, string>,
  codeConfig: CodeConfig,
  components: ComponentsConfig,
  ctx: EpubSectionContext = { treatments: new Map(), tocHtml: '' },
): string {
  const lines: string[] = [];
  const lang = xmlEsc(ctx.lang || 'es');
  lines.push('<?xml version="1.0" encoding="UTF-8"?>');
  lines.push('<!DOCTYPE html>');
  lines.push(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${lang}" xml:lang="${lang}">`);
  lines.push('<head>');
  lines.push(`  <title>${xmlEsc(section.title ?? '')}</title>`);
  lines.push('  <link rel="stylesheet" type="text/css" href="../styles/main.css"/>');
  lines.push('</head>');
  const sType = epubSectionType(section.sectionType);
  lines.push(`<body class="${epubBodyClass(section.sectionType)}" epub:type="${epubMatter(section.sectionType)}${sType ? ` ${sType}` : ''}">`);

  // Índice: lista enlazada en el propio libro (además del nav del lector).
  if (section.sectionType === 'TOC' && ctx.tocHtml) lines.push(ctx.tocHtml);

  // Parte: página separadora con etiqueta, título y subtítulo.
  if (section.sectionType === 'PART') {
    const { label, name } = sectionLabelParts(section);
    const sub = parseSectionStructure(section.settingsJson).subtitle;
    lines.push('  <section class="part">');
    if (label) lines.push(`    <p class="part-label">${xmlEsc(label)}</p>`);
    lines.push(`    <h1 class="part-title">${inlineXhtml(name)}</h1>`);
    if (sub) lines.push(`    <p class="part-sub">${inlineXhtml(sub)}</p>`);
    lines.push('  </section>');
  }

  for (const b of blocks) {
    const text = xmlEsc(b.contentText ?? '');
    // Formato en línea → <strong>/<em>/<code>/<a> (sin estilos en línea: van en main.css).
    const rich = inlineXhtml(b.contentText ?? '');
    // Color propio del bloque (inspector): único estilo en línea de los bloques de texto.
    const ownColor = resolveBlockColor(b);
    const cs = ownColor ? ` style="color: ${xmlEsc(ownColor)}"` : '';
    switch (b.blockType) {
      case 'HEADING_1': {
        // Título partido «CAPÍTULO 9 / Nombre» con filete, como en el PDF.
        const parts = components.headings.chapterStyle === 'split' ? splitTitleParts(b, section.sectionType) : null;
        if (parts?.label) lines.push(`  <h1 class="chap"${cs}><span class="chap-label">${xmlEsc(parts.label)}</span> <span class="chap-name">${inlineXhtml(parts.name)}</span></h1>`);
        else if (parts) lines.push(`  <h1 class="chap"${cs}><span class="chap-name">${rich}</span></h1>`);
        else lines.push(`  <h1${cs}>${rich}</h1>`);
        break;
      }
      case 'HEADING_2': lines.push(`  <h2 id="h-${xmlEsc(b.id)}"${cs}>${rich}</h2>`); break;
      case 'HEADING_3': lines.push(`  <h3${cs}>${rich}</h3>`); break;
      case 'HEADING_4': lines.push(`  <h4${cs}>${rich}</h4>`); break;
      case 'HEADING_5': lines.push(`  <h5${cs}>${rich}</h5>`); break;
      case 'HEADING_6': lines.push(`  <h6${cs}>${rich}</h6>`); break;
      case 'PARAGRAPH': {
        // Sangría y versalitas: la misma decisión que el PDF (paragraph-typography.ts).
        const t = ctx.treatments.get(b.id);
        const cls = [
          b.styleVariant && b.styleVariant !== 'default' ? b.styleVariant : '',
          t?.indentMm ? 'ind' : '',
        ].filter(Boolean).join(' ');
        const body = t?.leadSmallCaps ? wrapLeadingWords(rich, t.leadSmallCaps) : rich;
        lines.push(`  <p${cls ? ` class="${cls}"` : ''}${cs}>${body}</p>`);
        break;
      }
      case 'LIST': lines.push(`  ${listToNestedHtml(parseListMarkdown(b.contentText ?? ''), inlineXhtml)}`); break;
      case 'CALLOUT': {
        const c = parseCalloutContent(b.contentJson);
        const k = calloutStyleFor(components, c.kind);
        const border = k.style === 'top' ? `border-top: 3px solid ${k.border}` : `border-left: 3px solid ${k.border}`;
        const color = k.text ? `color: ${k.text}; ` : '';
        lines.push(`  <aside class="callout callout-${c.kind}" style="background: ${k.background}; ${border}; ${color}">`);
        lines.push(`    <p class="callout-label" style="color: ${k.labelColor}">${inlineXhtml(c.label || k.label)}</p>`);
        for (const part of parseCalloutBody(b.contentText ?? '')) lines.push(`    ${calloutPartXhtml(part, codeConfig)}`);
        lines.push('  </aside>');
        break;
      }
      case 'TABLE': {
        const t = parseTableMarkdown(b.contentText ?? '');
        const tc = parseTableContent(b.contentJson);
        const al = (i: number) => (t.align[i] && t.align[i] !== 'left' ? ` style="text-align: ${t.align[i]}"` : '');
        lines.push('  <table class="tbl">');
        lines.push(`    <thead><tr>${t.header.map((h, i) => `<th${al(i)}>${inlineXhtml(h)}</th>`).join('')}</tr></thead>`);
        lines.push(`    <tbody>${t.rows.map(r => `<tr>${t.header.map((_, i) => `<td${al(i)}>${inlineXhtml(r[i] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`);
        lines.push('  </table>');
        if (tc.caption.trim()) lines.push(`  <p class="tbl-cap">${inlineXhtml(tc.caption.trim())}</p>`);
        break;
      }
      case 'CODE': {
        // Mismo resaltado que el PDF (colores en línea); la caja la da main.css.
        const c = parseCodeContent(b.contentJson);
        const theme = c.variant === 'output' ? 'output' : codeConfig.theme;
        const code = codeLinesHtml(b.contentText ?? '', c, codeConfig).join('\n');
        const lang = c.language ? ` class="language-${xmlEsc(c.language)}"` : '';
        lines.push(`  <pre class="code code-${theme} code-${c.variant}"><code${lang}>${code}</code></pre>`);
        break;
      }
      case 'CENTERED_PHRASE': lines.push(`  <p class="centered"${cs}>${rich}</p>`); break;
      case 'SEPARATOR': {
        const sepContent = parseSeparatorContent(b.contentJson);
        const orn = sepContent.ornament;
        if (orn === 'accent') {
          // Filete de acento: <hr/> con borde del color y medidas del bloque.
          const a = separatorAccentOf(sepContent);
          const side = a.align === 'center' ? 'auto' : a.align === 'right' ? 'auto 0 auto auto' : '0 auto 0 0';
          const color = xmlEsc(separatorAccentColor(a, components.headings.ruleColor));
          lines.push(`  <hr class="accent-rule" style="border: 0; border-top: ${a.thicknessPt}pt solid ${color}; height: 0; width: ${a.widthMm}mm; max-width: 100%; margin: ${side}; margin-top: ${a.spaceAbovePt}pt; margin-bottom: ${a.spaceBelowPt}pt;"/>`);
          break;
        }
        const glyph = separatorTextGlyph(orn);
        if (glyph === null) lines.push('  <hr/>');
        else if (glyph === '') lines.push('  <p class="ornament">&#160;</p>');
        else lines.push(`  <p class="ornament">${xmlEsc(glyph)}</p>`);
        break;
      }
      case 'PAGE_BREAK': lines.push('  <p class="page-break"/>'); break;
      case 'BADGE': {
        // Colores y forma del bloque (placa, píldora…), como en el PDF.
        const bc = parseBadgeContent(b.contentJson);
        const radius = bc.shape === 'pill' ? '1em' : bc.shape === 'box' ? '0' : '0.3em';
        const frame = bc.shape === 'none' || bc.shape === 'underline'
          ? (bc.shape === 'underline' ? `border-bottom: 1px solid ${bc.stroke}` : 'border: none')
          : `border: 1px solid ${bc.stroke}; background: ${bc.fill}; border-radius: ${radius}`;
        lines.push(`  <p class="badge"><span style="${frame}">${text}</span></p>`);
        break;
      }
      case 'VERSE': {
        const v = parseVerseContent(b.contentJson);
        lines.push('  <div class="verse">');
        if ((b.contentText ?? '').trim()) lines.push(`    <p class="verse-text">${text}</p>`);
        if (v.reference.trim()) lines.push(`    <p class="verse-ref">${xmlEsc(v.reference)}</p>`);
        lines.push('  </div>');
        break;
      }
      case 'QUOTE': {
        const qlines = (b.contentText ?? '').split('\n');
        lines.push(`  <blockquote${cs}>`);
        // El color va también en cada <p>: la regla de párrafo de main.css no lo heredaría.
        qlines.forEach(l => lines.push(`    <p${cs}>${inlineXhtml(l)}</p>`));
        lines.push('  </blockquote>');
        break;
      }
      case 'IMAGE': {
        let parsed: { assetId?: string; altText?: string; caption?: string } = {};
        try { parsed = JSON.parse(b.contentJson ?? '{}'); } catch { /* noop */ }
        const filename = parsed.assetId ? assetFilenames.get(parsed.assetId) : undefined;
        const src = filename ? `../images/${filename}` : '';
        // Texto alternativo; si falta, el pie (mejor que una imagen muda).
        const alt = xmlEsc((parsed.altText ?? '').trim() || (parsed.caption ?? '').trim());
        if (src) {
          const full = parseImageBlockContent(b.contentJson).fillPage;
          lines.push(full ? '  <figure class="page-image">' : '  <figure>');
          lines.push(`    <img src="${src}" alt="${alt}"/>`);
          if (parsed.caption) lines.push(`    <figcaption>${xmlEsc(parsed.caption)}</figcaption>`);
          lines.push('  </figure>');
        }
        break;
      }
      case 'TITLE_PAGE': {
        // Portadilla: serie, título, subtítulo, autor y editorial.
        const tp = parseTitlePageContent(b.contentJson);
        lines.push(`  <section class="title-page" style="text-align: ${tp.textAlign}">`);
        if (tp.seriesLabel.trim()) lines.push(`    <p class="tp-series">${xmlEsc(tp.seriesLabel.trim())}</p>`);
        if (tp.title.trim()) lines.push(`    <h1 class="tp-title">${inlineXhtml(tp.title.trim())}</h1>`);
        if (tp.subtitle.trim()) lines.push(`    <p class="tp-subtitle">${inlineXhtml(tp.subtitle.trim())}</p>`);
        if (tp.authorLine.trim()) lines.push(`    <p class="tp-author">${xmlEsc(tp.authorLine.trim())}</p>`);
        if (tp.publisherInfo.trim()) lines.push(`    <p class="tp-publisher">${xmlEsc(tp.publisherInfo.trim())}</p>`);
        lines.push('  </section>');
        break;
      }
      case 'CHAPTER_OPENING': {
        let co: { chapterLabel?: string; title?: string; subtitle?: string; assetId?: string } = {};
        try { co = JSON.parse(b.contentJson ?? '{}'); } catch { /* noop */ }
        const coFile = co.assetId ? assetFilenames.get(co.assetId) : undefined;
        if (coFile) {
          lines.push('  <figure class="chapter-opening">');
          lines.push(`    <img src="../images/${coFile}" alt=""/>`);
          lines.push('  </figure>');
        }
        if (co.chapterLabel) lines.push(`  <p class="chapter-label">${xmlEsc(co.chapterLabel)}</p>`);
        if (co.title)        lines.push(`  <h1 class="chapter-title">${xmlEsc(co.title)}</h1>`);
        if (co.subtitle)     lines.push(`  <p class="chapter-subtitle">${xmlEsc(co.subtitle)}</p>`);
        break;
      }
    }
  }

  lines.push('</body>');
  lines.push('</html>');
  return lines.join('\n');
}

/** Una parte del cuerpo de una caja → XHTML. */
function calloutPartXhtml(part: CalloutPart, codeConfig: CodeConfig): string {
  if (part.type === 'p') return `<p>${inlineXhtml(part.text)}</p>`;
  if (part.type === 'list') return listToNestedHtml(part.items, inlineXhtml);
  const theme = part.content.variant === 'output' ? 'output' : codeConfig.theme;
  return `<pre class="code code-${theme} code-${part.content.variant}"><code>${codeLinesHtml(part.code, part.content, codeConfig).join('\n')}</code></pre>`;
}

/** Markdown en línea → XHTML válido para EPUB. */
function inlineXhtml(md: string): string {
  return renderInlineHtml(md, { bare: true });
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** href de la sección i dentro del EPUB (relativo a OEBPS/content/). */
function sectionHref(i: number): string {
  return `section-${String(i).padStart(3, '0')}.xhtml`;
}

/**
 * Índice dentro del libro (sección TOC): Partes, secciones y, según el ajuste del
 * índice, sus Títulos 2. Enlaces relativos a OEBPS/content/.
 */
function epubInBookToc(data: BookExportData, tocSections: DocumentSection[], cfg: TocConfig): string {
  const items: string[] = [];
  let inPart = false;
  for (const s of tocSections) {
    if (s.sectionType === 'TOC' || s.sectionType === 'COVER') continue;
    const href = sectionHref(data.sections.indexOf(s));
    const title = xmlEsc(s.title ?? s.sectionType);
    if (s.sectionType === 'PART') {
      if (inPart) items.push('      </ol></li>');
      items.push(`      <li class="toc-part"><a href="${href}">${title}</a><ol>`);
      inPart = true;
      continue;
    }
    const struct = parseSectionStructure(s.settingsJson);
    const h2 = cfg.headings !== 'none' && struct.tocHeadings
      ? (data.blocksBySectionId[s.id] ?? []).filter(b => b.blockType === 'HEADING_2' && b.contentText.trim()
        && (cfg.headings === 'all' || b.includeInToc))
      : [];
    const sub = h2.length
      ? `<ol>${h2.map(b => `<li><a href="${href}#h-${xmlEsc(b.id)}">${xmlEsc(inlinePlainText(b.contentText.trim()))}</a></li>`).join('')}</ol>`
      : '';
    items.push(`      <li><a href="${href}">${title}</a>${sub}</li>`);
  }
  if (inPart) items.push('      </ol></li>');
  if (!items.length) return '';
  return [
    '  <section class="toc-html">',
    cfg.showTitle ? `    <h1>${xmlEsc(cfg.titleText || 'Índice')}</h1>` : '',
    '    <ol>',
    ...items,
    '    </ol>',
    '  </section>',
  ].filter(Boolean).join('\n');
}

async function buildEpubZip(input: BookExportData, bookId: string): Promise<Uint8Array> {
  const JSZip = (await import('jszip')).default;
  const { assetDisplayUrl } = await import('$lib/services/assets.service');
  const zip = new JSZip();

  // Portada renderizada (imagen + texto, igual que en el PDF) → cover-image. La sección
  // Portada deja de ser una página del EPUB: KDP advierte que una página HTML de portada
  // además de la declarada puede salir dos veces. Sin la app de escritorio (o sin
  // Portada), se mantiene lo de antes: la sección como página y su imagen como portada.
  let renderedCover: Uint8Array | null = null;
  if (input.sections.some(s => s.sectionType === 'COVER') && coversAvailable()) {
    try {
      renderedCover = (await renderCoverJpeg(bookId, 2560))?.jpeg ?? null;
    } catch (err) {
      console.warn('[EPUB] No se pudo renderizar la portada; se usa la sección como página.', err);
    }
  }
  const data: BookExportData = renderedCover
    ? { ...input, sections: input.sections.filter(s => s.sectionType !== 'COVER') }
    : input;

  // mimetype — must be first, uncompressed
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  // (después de mimetype: tiene que ser la primera entrada del ZIP)
  if (renderedCover) zip.file('OEBPS/images/cover.jpg', renderedCover);

  // META-INF/container.xml
  zip.file('META-INF/container.xml', [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">',
    '  <rootfiles>',
    '    <rootfile full-path="OEBPS/package.opf" media-type="application/oebps-package+xml"/>',
    '  </rootfiles>',
    '</container>',
  ].join('\n'));

  // Fuentes propias del libro → OEBPS/fonts/ + @font-face (reflowable: solo familia)
  const fontAssets = data.assets.filter(a => a.assetType === 'font' && a.fontFamily);
  const fontFiles: { id: string; href: string; mime: string }[] = [];
  const fontFaceCss: string[] = [];
  await Promise.all(fontAssets.map(async (a) => {
    const ext = (a.fileExt || '.ttf').replace(/^\./, '').toLowerCase();
    const filename = `${a.id}.${ext}`;
    try {
      const resp = await fetch(assetDisplayUrl(bookId, a.storagePath));
      if (!resp.ok) return;
      zip.file(`OEBPS/fonts/${filename}`, await resp.arrayBuffer());
      fontFiles.push({ id: `font-${a.id}`, href: `fonts/${filename}`, mime: a.mimeType || `font/${ext}` });
      fontFaceCss.push(
        `@font-face { font-family: '${String(a.fontFamily).replace(/'/g, "\\'")}'; `
        + `src: url('../fonts/${filename}'); font-weight: ${a.fontWeight ?? 400}; `
        + `font-style: ${a.fontStyle === 'italic' ? 'italic' : 'normal'}; }`,
      );
    } catch {
      // Fuente no disponible: el lector usará su fuente por defecto
    }
  }));

  const roleStyles = resolveBookStyles(data.layout);
  const codeConfig = parseCodeConfig(data.layout.codeConfigJson);
  const components = parseComponentsConfig(data.layout.componentsConfigJson);
  const codeFont = roleStyles.CODE.fontFamily || "'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace";
  const familyRule = (selector: string, family: string | null) =>
    family ? `${selector} { font-family: ${family}; }` : '';

  // Styles
  const css = [
    ...fontFaceCss,
    `body { font-family: ${bookBaseFontFamily(data.layout)}; font-size: 1em; line-height: 1.5; margin: 0; padding: 0; }`,
    'h1, h2, h3, h4, h5, h6 { font-family: inherit; }',
    familyRule('p', roleStyles.PARAGRAPH.fontFamily),
    familyRule('h1', roleStyles.HEADING_1.fontFamily),
    familyRule('h2', roleStyles.HEADING_2.fontFamily),
    familyRule('h3', roleStyles.HEADING_3.fontFamily),
    familyRule('h4', roleStyles.HEADING_4.fontFamily),
    familyRule('h5', roleStyles.HEADING_5.fontFamily),
    familyRule('h6', roleStyles.HEADING_6.fontFamily),
    familyRule('blockquote', roleStyles.QUOTE.fontFamily),
    familyRule('.chapter-label', roleStyles.CHAPTER_OPENING_LABEL.fontFamily),
    familyRule('.chapter-title', roleStyles.CHAPTER_OPENING_TITLE.fontFamily),
    '.chapter-opening { margin: 0 0 1em; text-align: center; }',
    '.ornament { text-align: center; margin: 1em 0; letter-spacing: 0.2em; }',
    '.centered { text-align: center; }',
    '.badge { text-align: center; margin: 0.5em 0 1.4em; }',
    '.badge span { display: inline-block; padding: 0.25em 1.6em; border: 1px solid #4a3524; border-radius: 0.3em; background: #f3e3b5; font-weight: bold; }',
    '.verse { text-align: center; margin: 2em auto 1.5em; padding: 0.6em 0; border-top: 1px solid #999; border-bottom: 1px solid #999; max-width: 70%; }',
    '.verse-text { font-style: italic; margin: 0 0 0.3em; text-indent: 0; }',
    '.verse-ref { font-weight: bold; margin: 0; text-indent: 0; }',
    '.chapter-label { text-align: center; font-size: 0.85em; letter-spacing: 0.1em; text-transform: uppercase; }',
    '.chapter-title { text-align: center; font-size: 1.8em; margin: 0.5em 0; }',
    '.chapter-subtitle { text-align: center; font-size: 1.1em; font-style: italic; }',
    '.page-break { page-break-after: always; height: 0; margin: 0; padding: 0; }',
    'hr { border: none; border-top: 1px solid currentColor; opacity: 0.4; margin: 1em 0; }',
    'img { max-width: 100%; }',
    `code { font-family: ${codeFont}; font-size: 0.88em; }`,
    `pre.code { font-family: ${codeFont}; font-size: 0.78em; line-height: 1.42; white-space: pre-wrap; overflow-wrap: anywhere; margin: 0.6em 0 0.9em; padding: 0.7em 0.8em; border-radius: 3px; }`,
    'pre.code code { font-size: 1em; }',
    `pre.code-dark { background: #14212F; color: #E4EBF2; border-left: 3px solid ${codeConfig.accent}; }`,
    `pre.code-light { background: #F6F8FA; color: #1F2933; border: 1px solid #DCE3EA; border-left: 3px solid ${codeConfig.accent}; }`,
    'pre.code-output { background: #F5F7F9; color: #23313D; border: 1px solid #DCE3EA; font-size: 0.74em; }',
    'pre.code-error { border-left-color: #C0392B; }',
    'pre.code-norun { border-left-style: dashed; }',
    'aside.callout { margin: 0.9em 0 1.1em; padding: 0.6em 0.8em 0.4em 0.9em; border-radius: 0 3px 3px 0; font-size: 0.94em; }',
    'aside.callout p { margin: 0 0 0.5em; text-indent: 0; }',
    '.callout-label { font-size: 0.72em; font-weight: bold; letter-spacing: 0.14em; text-transform: uppercase; margin-bottom: 0.4em; }',
    'table.tbl { width: 100%; border-collapse: collapse; margin: 0.8em 0 1em; font-size: 0.86em; }',
    `table.tbl th { background: ${components.table.headerBackground}; color: ${components.table.headerColor}; text-align: left; padding: 0.3em 0.45em; }`,
    `table.tbl td { padding: 0.3em 0.45em; border-bottom: 1px solid ${components.table.rule}; vertical-align: top; }`,
    components.table.stripe ? `table.tbl tbody tr:nth-child(even) td { background: ${components.table.stripe}; }` : '',
    '.tbl-cap { font-size: 0.85em; opacity: 0.75; margin-top: -0.6em; }',
    `section.part { page-break-before: always; padding: 30% 1em 0; }`,
    `.part-label { text-transform: uppercase; letter-spacing: 0.3em; font-size: 0.8em; color: ${components.parts.accent}; text-indent: 0; }`,
    '.part-title { font-size: 2em; margin: 0.3em 0; }',
    '.part-sub { font-style: italic; opacity: 0.8; text-indent: 0; }',
    'ul, ol { margin: 0.4em 0 0.9em; padding-left: 1.4em; }',
    'li { margin: 0.15em 0; }',
    'ul.task-list { list-style: none; padding-left: 0.4em; }',
    'li.task .task-box { display: inline-block; width: 1.2em; }',
    // Diseño del libro (estilos, sangría, títulos partidos…): manda sobre lo anterior.
    epubDesignCss(roleStyles, components, { firstLineIndentMm: data.layout.firstLineIndent, hyphenate: data.layout.hyphenate }),
  ].filter(Boolean).join('\n');
  zip.file('OEBPS/styles/main.css', css);

  // Content XHTML files
  const imageEntries = blockImageAssets(data.sections, data.blocksBySectionId, data.assets);

  // Fetch image binary data and embed in zip; build assetId → filename map for XHTML
  const assetFilenames = new Map<string, string>();
  await Promise.all(imageEntries.map(async (img) => {
    const ext = img.storagePath.split('.').pop()?.toLowerCase() ?? 'jpg';
    const filename = `${img.assetId}.${ext}`;
    assetFilenames.set(img.assetId, filename);
    try {
      const url = assetDisplayUrl(bookId, img.storagePath);
      const resp = await fetch(url);
      if (resp.ok) {
        const buf = await resp.arrayBuffer();
        zip.file(`OEBPS/images/${filename}`, buf);
      }
    } catch {
      // Si no se puede obtener la imagen, omitir silenciosamente
    }
  }));

  const tocSections = data.sections.filter(s => s.includeInToc !== false);
  const typography = parseTypographyConfig(data.layout.typographyConfigJson);
  const tocHtml = epubInBookToc(data, tocSections, parseTocConfig(data.layout.tocConfigJson));

  for (let i = 0; i < data.sections.length; i++) {
    const s = data.sections[i];
    const blocks = data.blocksBySectionId[s.id] ?? [];
    const treatments = paragraphTreatments(
      blocks,
      s.sectionType,
      data.layout.firstLineIndent,
      typography,
      b => resolveEffectiveBookStyleForBlock(data.layout, { sectionType: s.sectionType }, b)?.textAlign ?? 'justify',
    );
    const xhtml = blocksToXhtml(s, blocks, i, assetFilenames, codeConfig, components, {
      treatments,
      tocHtml: s.sectionType === 'TOC' ? tocHtml : '',
      lang: data.book.languageCode || 'es',
    });
    zip.file(`OEBPS/content/section-${String(i).padStart(3, '0')}.xhtml`, xhtml);
  }

  // package.opf
  const manifestItems: string[] = [
    '    <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>',
    '    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>',
    '    <item id="css" href="styles/main.css" media-type="text/css"/>',
  ];
  const spineItems: string[] = [];

  for (let i = 0; i < data.sections.length; i++) {
    const id = `section-${String(i).padStart(3, '0')}`;
    manifestItems.push(`    <item id="${id}" href="content/${id}.xhtml" media-type="application/xhtml+xml"/>`);
    spineItems.push(`    <itemref idref="${id}"/>`);
  }

  for (const f of fontFiles) {
    manifestItems.push(`    <item id="${f.id}" href="${f.href}" media-type="${f.mime}"/>`);
  }

  // Imagen de portada: la del libro o la primera imagen de la sección Portada. Los
  // lectores (Apple Books, Kobo, Kindle) la usan como miniatura en la biblioteca.
  const coverSection = data.sections.find(s => s.sectionType === 'COVER');
  const coverBlockAsset = coverSection
    ? (data.blocksBySectionId[coverSection.id] ?? [])
      .filter(b => b.blockType === 'IMAGE')
      .map(b => parseImageBlockContent(b.contentJson).assetId)
      .find((id): id is string => !!id && assetFilenames.has(id))
    : undefined;
  const coverAssetId = renderedCover
    ? null
    : data.book.coverAssetId && assetFilenames.has(data.book.coverAssetId)
      ? data.book.coverAssetId
      : coverBlockAsset ?? null;
  const coverItemId = renderedCover ? 'cover-image' : coverAssetId ? `img-${coverAssetId}` : null;
  if (renderedCover) manifestItems.push('    <item id="cover-image" href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"/>');

  for (const img of imageEntries) {
    const filename = assetFilenames.get(img.assetId);
    if (!filename) continue; // skip images that failed to fetch
    const props = img.assetId === coverAssetId ? ' properties="cover-image"' : '';
    manifestItems.push(`    <item id="img-${img.assetId}" href="images/${filename}" media-type="${img.mimeType}"${props}/>`);
  }

  // Datos para los metadatos de accesibilidad.
  const allBlocks = data.sections.flatMap(sec => data.blocksBySectionId[sec.id] ?? []);
  const imageBlocks = allBlocks.filter(b => b.blockType === 'IMAGE' && parseImageBlockContent(b.contentJson).assetId);
  const a11yFacts = {
    hasImages: imageBlocks.length > 0,
    allImagesHaveAlt: imageBlocks.every(b => {
      const c = parseImageBlockContent(b.contentJson);
      return !!(c.altText.trim() || c.caption.trim());
    }),
    hasTables: allBlocks.some(b => b.blockType === 'TABLE'),
  };
  const opf = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">',
    '  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">',
    // Identificador, títulos, autor, editorial, serie, palabras clave y accesibilidad.
    ...epubMetadataLines(data.book, parsePublicationMetadata(data.book.publicationJson), a11yFacts,
      new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')),
    // EPUB 2 / Kindle: la portada también por <meta name="cover">.
    coverItemId ? `    <meta name="cover" content="${coverItemId}"/>` : '',
    '  </metadata>',
    '  <manifest>',
    ...manifestItems,
    '  </manifest>',
    '  <spine toc="ncx">',
    ...spineItems,
    '  </spine>',
    '</package>',
  ].filter(Boolean).join('\n');
  zip.file('OEBPS/package.opf', opf);

  // nav.xhtml (EPUB 3 TOC)
  // Índice anidado: Parte → capítulos → Títulos 2 (con ancla en el XHTML).
  const navItems: string[] = [];
  let inPart = false;
  for (const s of tocSections) {
    const idx = data.sections.indexOf(s);
    const href = `content/section-${String(idx).padStart(3, '0')}.xhtml`;
    const title = xmlEsc(s.title ?? s.sectionType);
    if (s.sectionType === 'PART') {
      if (inPart) navItems.push('      </ol></li>');
      navItems.push(`      <li><a href="${href}">${title}</a><ol>`);
      inPart = true;
      continue;
    }
    const h2 = parseSectionStructure(s.settingsJson).tocHeadings
      ? (data.blocksBySectionId[s.id] ?? []).filter(b => b.blockType === 'HEADING_2' && b.contentText.trim())
      : [];
    const sub = h2.length
      ? `<ol>${h2.map(b => `<li><a href="${href}#h-${xmlEsc(b.id)}">${xmlEsc(inlinePlainText(b.contentText.trim()))}</a></li>`).join('')}</ol>`
      : '';
    navItems.push(`      <li><a href="${href}">${title}</a>${sub}</li>`);
  }
  if (inPart) navItems.push('      </ol></li>');
  // Puntos de referencia: los lectores los usan para «Ir al índice» / «Ir al comienzo».
  const idxOf = (t: (s: DocumentSection) => boolean) => data.sections.findIndex(t);
  const coverIdx = idxOf(s => s.sectionType === 'COVER');
  const tocIdx = idxOf(s => s.sectionType === 'TOC');
  const bodyIdx = idxOf(s => epubMatter(s.sectionType) === 'bodymatter');
  const landmarkItems = [
    coverIdx >= 0 ? `      <li><a epub:type="cover" href="content/${sectionHref(coverIdx)}">Portada</a></li>` : '',
    `      <li><a epub:type="toc" href="${tocIdx >= 0 ? `content/${sectionHref(tocIdx)}` : '#toc'}">Índice</a></li>`,
    bodyIdx >= 0 ? `      <li><a epub:type="bodymatter" href="content/${sectionHref(bodyIdx)}">Comienzo</a></li>` : '',
  ].filter(Boolean);
  const landmarks = [
    '  <nav epub:type="landmarks" id="landmarks" hidden="hidden">',
    '    <h2>Referencias</h2>',
    '    <ol>',
    ...landmarkItems,
    '    </ol>',
    '  </nav>',
  ];
  const navLang = xmlEsc(data.book.languageCode || 'es');
  const nav = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE html>',
    `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="${navLang}" xml:lang="${navLang}">`,
    '<head><title>Índice</title></head>',
    '<body>',
    '  <nav epub:type="toc" id="toc">',
    '    <h1>Índice</h1>',
    '    <ol>',
    ...navItems,
    '    </ol>',
    '  </nav>',
    ...landmarks,
    '</body>',
    '</html>',
  ].join('\n');
  zip.file('OEBPS/nav.xhtml', nav);

  // toc.ncx (EPUB 2 compatibility)
  const ncxPoints = tocSections.map((s, i) => {
    const idx = data.sections.indexOf(s);
    const href = `content/section-${String(idx).padStart(3, '0')}.xhtml`;
    return [
      `  <navPoint id="navPoint-${i + 1}" playOrder="${i + 1}">`,
      `    <navLabel><text>${xmlEsc(s.title ?? s.sectionType)}</text></navLabel>`,
      `    <content src="${href}"/>`,
      `  </navPoint>`,
    ].join('\n');
  });
  const ncx = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">',
    '<head>',
    `  <meta name="dtb:uid" content="${xmlEsc(epubIdentifier(data.book, parsePublicationMetadata(data.book.publicationJson)))}"/>`,
    '</head>',
    `<docTitle><text>${xmlEsc(data.book.title)}</text></docTitle>`,
    '<navMap>',
    ...ncxPoints,
    '</navMap>',
    '</ncx>',
  ].join('\n');
  zip.file('OEBPS/toc.ncx', ncx);

  return zip.generateAsync({ type: 'uint8array', mimeType: 'application/epub+zip' });
}

export async function exportEpub(bookId: string): Promise<{ success: boolean; path?: string; canceled?: boolean }> {
  const api = getPlatformAdapter();
  const data = await buildBookExportData(bookId);
  const bytes = await buildEpubZip(data, bookId);
  const safeTitle = data.book.title.replace(/[/\\?%*:|"<>]/g, '-');
  return api.saveExportFile(
    bytes as unknown as Buffer,
    `${safeTitle}.epub`,
    [{ name: 'EPUB', extensions: ['epub'] }],
  );
}

// ─── DOCX ─────────────────────────────────────────────────────────────────────

async function buildDocxBuffer(data: BookExportData): Promise<Uint8Array> {
  const {
    Document, Packer, Paragraph, TextRun, ImageRun, HeadingLevel,
    AlignmentType, BorderStyle, PageOrientation, ExternalHyperlink, ShadingType,
    Table, TableRow, TableCell, WidthType,
  } = await import('docx');
  const docxComponents = parseComponentsConfig(data.layout.componentsConfigJson);

  /** Markdown en línea → runs de Word (negrita, cursiva, código, enlaces). */
  const inlineRuns = (md: string, base: { italics?: boolean; bold?: boolean; smallCaps?: boolean } = {}) =>
    parseInline(md).map(seg => {
      const run = new TextRun({
        text: seg.text,
        bold: base.bold || seg.strong || undefined,
        italics: base.italics || seg.em || undefined,
        font: seg.code ? 'Consolas' : undefined,
        smallCaps: base.smallCaps || undefined,
        style: seg.href ? 'Hyperlink' : undefined,
      });
      const href = seg.href ? safeHref(seg.href) : null;
      return href && /^(https?:|mailto:)/i.test(href) ? new ExternalHyperlink({ link: href, children: [run] }) : run;
    });

  // Import estático: el import dinámico de un módulo que ya está en el paquete fallaba en
  // el build de producción («pageDimensionsMm is not a function»).
  const { widthMm, heightMm } = pageDimensionsMm(data.layout);

  // 1 mm = 56.69 twips; docx uses twips
  const toTwips = (mm: number) => Math.round(mm * 56.69);

  const children: (InstanceType<typeof Paragraph> | InstanceType<typeof Table>)[] = [];

  for (const section of data.sections) {
    if (section.sectionType === 'PART') {
      const { label, name } = sectionLabelParts(section);
      const sub = parseSectionStructure(section.settingsJson).subtitle;
      children.push(new Paragraph({
        children: [new TextRun({ text: (label ?? '').toUpperCase(), bold: true, size: 20 })],
        pageBreakBefore: true, spacing: { before: 2400, after: 120 },
      }));
      children.push(new Paragraph({ children: inlineRuns(name), heading: HeadingLevel.TITLE }));
      if (sub) children.push(new Paragraph({ children: inlineRuns(sub, { italics: true }) }));
    }
    // Sangría de primera línea: la misma regla que el PDF y el EPUB.
    const docxTreat = paragraphTreatments(
      data.blocksBySectionId[section.id] ?? [],
      section.sectionType,
      data.layout.firstLineIndent,
      parseTypographyConfig(data.layout.typographyConfigJson),
      b => resolveEffectiveBookStyleForBlock(data.layout, { sectionType: section.sectionType }, b)?.textAlign ?? 'justify',
    );
    for (const block of data.blocksBySectionId[section.id] ?? []) {
      const text = block.contentText ?? '';

      switch (block.blockType) {
        case 'HEADING_1':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_1 }));
          break;
        case 'HEADING_2':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_2 }));
          break;
        case 'HEADING_3':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_3 }));
          break;
        case 'HEADING_4':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_4 }));
          break;
        case 'HEADING_5':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_5 }));
          break;
        case 'HEADING_6':
          children.push(new Paragraph({ children: inlineRuns(text), heading: HeadingLevel.HEADING_6 }));
          break;
        case 'PARAGRAPH': {
          const t = docxTreat.get(block.id);
          if (t?.leadSmallCaps) {
            // Versalitas en las primeras palabras: corte sobre el texto visible y cada
            // trozo vuelve a Markdown equilibrado (no deja «**» abiertos).
            const plain = inlinePlainText(text);
            const re = /\S+/gu;
            let cut = plain.length;
            for (let n = 0, m = re.exec(plain); m; m = re.exec(plain)) {
              if (++n === t.leadSmallCaps) { cut = m.index + m[0].length; break; }
            }
            const head = sliceInline(text, 0, cut);
            const tail = sliceInline(text, cut);
            children.push(new Paragraph({ children: [...inlineRuns(head, { smallCaps: true }), ...inlineRuns(tail)] }));
          } else {
            children.push(new Paragraph({
              children: inlineRuns(text),
              ...(t?.indentMm ? { indent: { firstLine: toTwips(t.indentMm) } } : {}),
            }));
          }
          break;
        }
        case 'CALLOUT': {
          // Párrafos sombreados con filete a la izquierda; la etiqueta, en negrita y color.
          const c = parseCalloutContent(block.contentJson);
          const k = calloutStyleFor(docxComponents, c.kind);
          const fill = k.background.replace('#', '');
          const box = {
            shading: { type: ShadingType.CLEAR, color: 'auto', fill },
            border: { left: { style: BorderStyle.SINGLE, size: 18, space: 6, color: k.border.replace('#', '') } },
            indent: { left: toTwips(2), right: toTwips(2) },
          };
          children.push(new Paragraph({ ...box, spacing: { before: 160, after: 40 },
            children: [new TextRun({ text: c.label || k.label, bold: true, size: 14, color: k.labelColor.replace('#', '') })] }));
          for (const part of parseCalloutBody(text)) {
            if (part.type === 'p') children.push(new Paragraph({ ...box, spacing: { after: 60 }, children: inlineRuns(part.text) }));
            else if (part.type === 'list') for (const it of part.items) {
              children.push(new Paragraph({ ...box, spacing: { after: 30 }, children: [new TextRun(`${listMarkerText(it)}\t`), ...inlineRuns(it.text)] }));
            }
            else for (const ln of part.code.split('\n')) {
              children.push(new Paragraph({ ...box, spacing: { after: 0 }, children: [new TextRun({ text: ln || ' ', font: 'Consolas', size: 15 })] }));
            }
          }
          children.push(new Paragraph({ children: [], spacing: { after: 120 } }));
          break;
        }
        case 'TABLE': {
          const t = parseTableMarkdown(text);
          const tc = parseTableContent(block.contentJson);
          const head = docxComponents.table;
          const mkCell = (md: string, header: boolean, i: number) => new TableCell({
            children: [new Paragraph({
              alignment: t.align[i] === 'center' ? AlignmentType.CENTER : t.align[i] === 'right' ? AlignmentType.RIGHT : AlignmentType.LEFT,
              children: header
                ? parseInline(md).map(seg => new TextRun({ text: seg.text, bold: true, color: head.headerColor.replace('#', ''), size: 17 }))
                : inlineRuns(md),
            })],
            shading: header ? { type: ShadingType.CLEAR, color: 'auto', fill: head.headerBackground.replace('#', '') } : undefined,
          });
          children.push(new Table({
            width: { size: 100, type: WidthType.PERCENTAGE },
            rows: [
              new TableRow({ tableHeader: true, children: t.header.map((h, i) => mkCell(h, true, i)) }),
              ...t.rows.map(r => new TableRow({ children: t.header.map((_, i) => mkCell(r[i] ?? '', false, i)) })),
            ],
          }));
          if (tc.caption.trim()) children.push(new Paragraph({ children: inlineRuns(tc.caption.trim(), { italics: true }), spacing: { after: 160 } }));
          break;
        }
        case 'CODE': {
          // Un párrafo por renglón, monoespaciado y sombreado (Word no tiene resaltado).
          const c = parseCodeContent(block.contentJson);
          const codeLines = text.replace(/\r\n/g, '\n').replace(/\t/g, '    ').replace(/\n+$/, '').split('\n');
          codeLines.forEach((ln, idx) => {
            children.push(new Paragraph({
              children: [new TextRun({ text: ln || ' ', font: 'Consolas', size: c.variant === 'output' ? 15 : 16 })],
              shading: { type: ShadingType.CLEAR, color: 'auto', fill: c.variant === 'output' ? 'F5F7F9' : 'EEF1F4' },
              spacing: { before: idx === 0 ? 120 : 0, after: idx === codeLines.length - 1 ? 160 : 0, line: 240 },
              keepLines: true,
            }));
          });
          break;
        }
        case 'LIST':
          for (const it of parseListMarkdown(text)) {
            if (it.kind === 'bullet') {
              children.push(new Paragraph({ children: inlineRuns(it.text), bullet: { level: Math.min(it.level, 8) } }));
            } else {
              // Numeradas y casillas: la marca va como texto (no requiere definir numeraciones).
              children.push(new Paragraph({
                children: [new TextRun(`${listMarkerText(it)}\t`), ...inlineRuns(it.text)],
                indent: { left: toTwips(6 + it.level * 6), hanging: toTwips(6) },
              }));
            }
          }
          break;
        case 'CENTERED_PHRASE':
          children.push(new Paragraph({
            children: inlineRuns(text),
            alignment: AlignmentType.CENTER,
          }));
          break;
        case 'QUOTE':
          children.push(new Paragraph({
            children: inlineRuns(text, { italics: true }),
            indent: { left: toTwips(10) },
          }));
          break;
        case 'BADGE':
          children.push(new Paragraph({
            children: [new TextRun({ text, bold: true })],
            alignment: AlignmentType.CENTER,
            border: {
              top:    { style: BorderStyle.SINGLE, size: 6, space: 2, color: '4A3524' },
              bottom: { style: BorderStyle.SINGLE, size: 6, space: 2, color: '4A3524' },
            },
            spacing: { after: 240 },
          }));
          break;
        case 'VERSE': {
          const v = parseVerseContent(block.contentJson);
          const runs = [] as InstanceType<typeof TextRun>[];
          if (text.trim()) runs.push(new TextRun({ text, italics: true }));
          if (v.reference.trim()) runs.push(new TextRun({ text: v.reference, bold: true, break: text.trim() ? 1 : 0 }));
          children.push(new Paragraph({
            children: runs,
            alignment: AlignmentType.CENTER,
            border: {
              top:    { style: BorderStyle.SINGLE, size: 4, space: 4, color: '999999' },
              bottom: { style: BorderStyle.SINGLE, size: 4, space: 4, color: '999999' },
            },
            spacing: { before: 240, after: 240 },
          }));
          break;
        }
        case 'SEPARATOR': {
          const sepContent = parseSeparatorContent(block.contentJson);
          if (sepContent.ornament === 'accent') {
            // Filete de acento: borde inferior del color y grosor del bloque; el ancho se
            // consigue con sangrías (márgenes de Word por defecto: 1 in a cada lado).
            const a = separatorAccentOf(sepContent);
            const color = separatorAccentColor(a, docxComponents.headings.ruleColor);
            const textWidthMm = Math.max(20, widthMm - 2 * 25.4);
            const spare = Math.max(0, textWidthMm - a.widthMm);
            const [left, right] = a.align === 'center' ? [spare / 2, spare / 2] : a.align === 'right' ? [spare, 0] : [0, spare];
            children.push(new Paragraph({
              children: [],
              indent: { left: toTwips(left), right: toTwips(right) },
              spacing: { before: Math.round(a.spaceAbovePt * 20), after: Math.round(a.spaceBelowPt * 20), line: 20, lineRule: 'exact' },
              border: {
                bottom: {
                  style: BorderStyle.SINGLE,
                  // Word mide el borde en octavos de punto (máx. 96 = 12 pt).
                  size: Math.min(96, Math.max(2, Math.round(a.thicknessPt * 8))),
                  space: 0,
                  color: color.startsWith('#') ? color.slice(1) : 'auto',
                },
              },
            }));
            break;
          }
          children.push(new Paragraph({
            children: [],
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: 'auto' } },
          }));
          break;
        }
        case 'PAGE_BREAK':
          children.push(new Paragraph({
            children: [new TextRun({ text: '', break: 1 })],
            pageBreakBefore: true,
          }));
          break;
        case 'CHAPTER_OPENING': {
          let co: { chapterLabel?: string; title?: string; subtitle?: string } = {};
          try { co = JSON.parse(block.contentJson ?? '{}'); } catch { /* noop */ }
          if (co.chapterLabel) children.push(new Paragraph({
            text: co.chapterLabel,
            alignment: AlignmentType.CENTER,
          }));
          if (co.title) children.push(new Paragraph({
            text: co.title,
            heading: HeadingLevel.HEADING_1,
            alignment: AlignmentType.CENTER,
          }));
          if (co.subtitle) children.push(new Paragraph({
            text: co.subtitle,
            heading: HeadingLevel.HEADING_2,
            alignment: AlignmentType.CENTER,
          }));
          break;
        }
      }
    }
  }

  const pubMeta = parsePublicationMetadata(data.book.publicationJson);
  const doc = new Document({
    // Propiedades del documento (Archivo → Información en Word).
    title: data.book.title,
    subject: data.book.subtitle || undefined,
    creator: data.book.authorName || undefined,
    description: data.book.description || undefined,
    keywords: pubMeta.keywords.join(', ') || undefined,
    sections: [{
      properties: {
        page: {
          size: {
            width:  toTwips(widthMm),
            height: toTwips(heightMm),
          },
        },
      },
      children,
    }],
  });

  // Packer.toBuffer usa nodebuffer (Node.js only) y falla en el renderer de Electron.
  // Packer.toBlob devuelve un Blob estándar de Web API, compatible con cualquier entorno.
  const blob = await Packer.toBlob(doc);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function exportDocx(bookId: string): Promise<{ success: boolean; path?: string; canceled?: boolean }> {
  const api = getPlatformAdapter();
  const data = await buildBookExportData(bookId);
  const bytes = await buildDocxBuffer(data);
  const safeTitle = data.book.title.replace(/[/\\?%*:|"<>]/g, '-');
  return api.saveExportFile(
    bytes as unknown as Buffer,
    `${safeTitle}.docx`,
    [{ name: 'Word Document', extensions: ['docx'] }],
  );
}

// ─── PDF (via Electron printToPDF) ───────────────────────────────────────────

export async function exportPdf(
  bookId: string,
  format: 'screen' | 'print',
  /** Solo impresión: sin Portada ni Contraportada (interior para KDP; la cubierta va aparte). */
  opts: { interior?: boolean } = {},
): Promise<{ success: boolean; path?: string; canceled?: boolean }> {
  const api = getPlatformAdapter();

  // Determine base URL: use the current window origin
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:5173';

  const data = await buildBookExportData(bookId);
  const interior = format === 'print' && !!opts.interior;
  const pdfBuffer = await api.renderBookPdf(bookId, { format, baseUrl, interior });

  const safeTitle = data.book.title.replace(/[/\\?%*:|"<>]/g, '-');
  const suffix = format === 'print' ? (interior ? '_interior' : '_impresion') : '_pantalla';

  return api.saveExportFile(
    pdfBuffer,
    `${safeTitle}${suffix}.pdf`,
    [{ name: 'PDF', extensions: ['pdf'] }],
  );
}
