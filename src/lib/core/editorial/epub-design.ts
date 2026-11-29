/**
 * epub-design.ts — el diseño del libro llevado al EPUB.
 *
 * El EPUB es reflowable: el lector elige el tamaño de letra. Por eso todo va en `em`
 * relativo al cuerpo del párrafo (no en pt) y sin anchos fijos. De los estilos del
 * libro se toman alineación, interlineado, márgenes, tamaños relativos, peso, color,
 * espaciado y mayúsculas; de la tipografía, la sangría y las versalitas; de los
 * componentes, títulos partidos, pies de figura, etiquetas y tablas.
 *
 * Semántica: `epub:type` en <body> (frontmatter/bodymatter/backmatter + tipo de
 * sección) y `landmarks` en el nav.
 */

import type { SectionType } from '$lib/core/domain/section';
import type { BookStyleDefinition, BookStyleMap } from './book-styles';
import type { ComponentsConfig } from './components-config';

const MM_TO_PT = 72 / 25.4;

function num(v: number, digits = 3): string {
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

/** CSS de un rol de texto en em relativos al cuerpo del párrafo. */
function roleRule(selector: string, s: BookStyleDefinition, body: number, extra: string[] = [], maxTopEm = Infinity): string {
  const em = (pt: number) => `${num(pt / body)}em`;
  const top = `${num(Math.min(s.marginTop / body, maxTopEm))}em`;
  const decl = [
    `font-size: ${num(s.fontSize / body)}em`,
    `line-height: ${num(s.lineHeight, 2)}`,
    `text-align: ${s.textAlign}`,
    `font-weight: ${s.fontWeight >= 600 ? 'bold' : s.fontWeight >= 500 ? '500' : 'normal'}`,
    `margin: ${top} 0 ${em(s.marginBottom)}`,
    s.letterSpacing ? `letter-spacing: ${num(s.letterSpacing)}em` : '',
    s.textTransform && s.textTransform !== 'none' ? `text-transform: ${s.textTransform}` : '',
    s.color ? `color: ${s.color}` : '',
    ...extra,
  ].filter(Boolean);
  return `${selector} { ${decl.join('; ')}; }`;
}

/** Sangría en mm → em del párrafo (para `p.ind`). */
export function indentEm(indentMm: number, bodyPt: number): number {
  return Math.round(((indentMm * MM_TO_PT) / Math.max(1, bodyPt)) * 1000) / 1000;
}

export interface EpubDesignOptions {
  firstLineIndentMm: number;
  /** Guionización del libro: el lector la aplica con el idioma del documento (lang). */
  hyphenate?: boolean;
}

/**
 * Hoja de estilos del diseño. Va DESPUÉS de la base de export.service.ts: lo que el
 * libro define manda sobre los valores genéricos.
 */
export function epubDesignCss(roles: BookStyleMap, components: ComponentsConfig, opts: EpubDesignOptions): string {
  const P = roles.PARAGRAPH;
  const body = Math.max(1, P.fontSize);
  const em = (pt: number) => `${num(pt / body)}em`;
  const h = components.headings;
  const f = components.figures;
  const rules: string[] = [
    // Párrafo: sin sangría por defecto; `ind` la añade donde toca (paragraph-typography.ts).
    roleRule('p', P, body, ['text-indent: 0', 'orphans: 2', 'widows: 2',
      ...(opts.hyphenate ? ['-webkit-hyphens: auto', '-epub-hyphens: auto', 'hyphens: auto'] : [])]).replace(/font-size: [^;]+; /, ''),
    `p.ind { text-indent: ${indentEm(opts.firstLineIndentMm, body)}em; }`,
    'p.rights { font-size: 0.8em; text-align: left; }',
    'p.dedication { text-align: center; font-style: italic; }',
    '.lead-sc { font-variant: small-caps; letter-spacing: 0.04em; }',
    '.nw { white-space: nowrap; }',
    // La apertura baja del PDF (un tercio de página) no tiene sentido en un móvil: tope de 4 em.
    roleRule('h1', roles.HEADING_1, body, ['page-break-after: avoid', 'hyphens: manual', '-webkit-hyphens: manual'], 4),
    roleRule('h2', roles.HEADING_2, body, ['page-break-after: avoid', 'hyphens: manual', '-webkit-hyphens: manual'], 3),
    roleRule('h3', roles.HEADING_3, body, ['page-break-after: avoid']),
    roleRule('h4', roles.HEADING_4, body, ['page-break-after: avoid']),
    roleRule('h5', roles.HEADING_5, body, ['page-break-after: avoid']),
    roleRule('h6', roles.HEADING_6, body, ['page-break-after: avoid']),
    // Título de portada (Título 1 en la Portada usa el rol TITLE en el PDF)
    roleRule('body.cover h1, body.titlepage h1', roles.TITLE, body),
    roleRule('blockquote', roles.QUOTE, body, ['padding: 0 1em']),
    'blockquote p { margin: 0 0 0.4em; text-align: inherit; }',
    roleRule('p.centered', roles.CENTERED_PHRASE, body, ['text-indent: 0']),
    `ul, ol { font-size: ${num(roles.LIST.fontSize / body)}em; line-height: ${num(roles.LIST.lineHeight, 2)}; margin: ${em(roles.LIST.marginTop)} 0 ${em(roles.LIST.marginBottom)}; }`,
    `li { text-align: ${roles.LIST.textAlign}; }`,
    `table.tbl { font-size: ${num(roles.TABLE.fontSize / body)}em; }`,
    `aside.callout { font-size: ${num(roles.CALLOUT.fontSize / body)}em; line-height: ${num(roles.CALLOUT.lineHeight, 2)}; }`,
    `pre.code { font-size: ${num(Math.min(roles.CODE.fontSize / body, 0.9))}em; }`,
    `p.badge span { font-size: ${num(roles.BADGE.fontSize / body)}em; }`,
    roles.BADGE.color ? `p.badge span { color: ${roles.BADGE.color}; }` : '',
    // Portadilla
    'section.title-page { padding-top: 20%; }',
    'section.title-page p { text-indent: 0; text-align: inherit; }',
    '.tp-series { font-size: 0.8em; letter-spacing: 0.2em; text-transform: uppercase; }',
    '.tp-subtitle { font-size: 1.15em; font-style: italic; margin-top: 0.5em; }',
    '.tp-author { font-size: 1.1em; margin-top: 3em; }',
    '.tp-publisher { font-size: 0.85em; margin-top: 4em; }',
    // Figuras
    'figure { margin: 1em 0; text-align: center; page-break-inside: avoid; }',
    'figure img { max-width: 100%; height: auto; }',
    f.captionStyle === 'bar'
      ? `figcaption { font-size: 0.82em; text-align: left; margin-top: 0.4em; padding-left: 0.6em; border-left: 2px solid ${f.accent}; opacity: 0.85; }`
      : 'figcaption { font-size: 0.85em; font-style: italic; text-align: center; margin-top: 0.4em; opacity: 0.85; }',
    // Ilustración a página completa: página propia, entera en pantalla
    'figure.page-image { page-break-before: always; page-break-after: always; margin: 0; }',
    'figure.page-image img { max-height: 95vh; max-width: 100%; }',
    // Índice en el cuerpo del libro
    'nav.toc-html ol, section.toc-html ol { list-style: none; padding-left: 0; margin: 0.6em 0; }',
    'section.toc-html li { margin: 0.35em 0; text-indent: 0; text-align: left; }',
    'section.toc-html li li { margin: 0.15em 0 0.15em 1.4em; font-size: 0.92em; }',
    'section.toc-html li.toc-part { margin-top: 1em; font-weight: bold; text-transform: uppercase; letter-spacing: 0.06em; }',
    'section.toc-html a { text-decoration: none; color: inherit; }',
  ];
  if (h.chapterStyle === 'split') {
    rules.push(
      h.rule ? `h1.chap { border-bottom: 2.5pt solid ${h.ruleColor}; padding-bottom: 0.3em; }` : '',
      `h1.chap .chap-label { display: block; font-size: 0.43em; font-weight: 600; letter-spacing: 0.18em; text-transform: uppercase; color: ${h.labelColor}; margin-bottom: 0.45em; }`,
      'h1.chap .chap-name { display: block; }',
    );
  }
  return rules.filter(Boolean).join('\n');
}

/** Parte del libro para `epub:type` en <body>. */
export function epubMatter(t: SectionType): 'frontmatter' | 'bodymatter' | 'backmatter' {
  switch (t) {
    case 'COVER': case 'TITLE_PAGE': case 'CREDITS': case 'RIGHTS': case 'DEDICATION':
    case 'TOC': case 'PREFACE': case 'BLANK':
      return 'frontmatter';
    case 'APPENDIX': case 'AUTHOR_NOTE': case 'BIBLIOGRAPHY': case 'INDEX_ANALYTICAL':
    case 'COLOPHON': case 'BACK_COVER':
      return 'backmatter';
    default:
      return 'bodymatter';
  }
}

/** Término de EPUB Structural Semantics del tipo de sección (null = ninguno). */
export function epubSectionType(t: SectionType): string | null {
  switch (t) {
    case 'COVER': return 'cover';
    case 'TITLE_PAGE': return 'titlepage';
    case 'CREDITS': case 'RIGHTS': return 'copyright-page';
    case 'DEDICATION': return 'dedication';
    case 'TOC': return 'toc';
    case 'PREFACE': return 'preface';
    case 'PROLOGUE': return 'prologue';
    case 'CHAPTER': return 'chapter';
    case 'PART': return 'part';
    case 'EPILOGUE': return 'epilogue';
    case 'APPENDIX': return 'appendix';
    case 'AUTHOR_NOTE': return 'afterword';
    case 'BIBLIOGRAPHY': return 'bibliography';
    case 'INDEX_ANALYTICAL': return 'index';
    case 'COLOPHON': return 'colophon';
    default: return null;
  }
}

/** Clase CSS de <body> para estilos por tipo de sección (portada, portadilla…). */
export function epubBodyClass(t: SectionType): string {
  return t.toLowerCase().replace(/_/g, '-').replace('title-page', 'titlepage');
}
