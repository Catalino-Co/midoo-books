/**
 * epub-metadata.ts — bloque <metadata> del package.opf.
 *
 *   - Identificador: urn:isbn:… si el ISBN del ebook es válido; si no, urn:uuid:<id del libro>.
 *   - Dublin Core: título, subtítulo (title-type), autor (rol aut), idioma, editorial,
 *     fecha, descripción, palabras clave.
 *   - Serie: belongs-to-collection + collection-type + group-position.
 *   - Accesibilidad (EPUB Accessibility 1.1): accessMode, accessModeSufficient,
 *     accessibilityFeature, accessibilityHazard y accessibilitySummary, calculados según
 *     el contenido. No se declara conformidad (dcterms:conformsTo): eso exige una
 *     revisión que la app no hace.
 */

import {
  isValidIsbn,
  isValidPublicationDate,
  normalizeIsbn,
  type PublicationMetadata,
} from './publication-metadata';

export interface EpubAccessibilityFacts {
  /** Hay imágenes en el libro. */
  hasImages: boolean;
  /** Todas las imágenes tienen texto alternativo (o pie). */
  allImagesHaveAlt: boolean;
  /** Hay tablas. */
  hasTables: boolean;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Identificador único del paquete. */
/** Lo que se necesita del libro (estructural: vale un BookProject). */
export interface EpubBookInfo {
  id: string;
  title: string;
  subtitle?: string;
  authorName?: string;
  description?: string;
  languageCode?: string;
}

export function epubIdentifier(book: Pick<EpubBookInfo, 'id'>, pub: PublicationMetadata): string {
  const isbn = normalizeIsbn(pub.isbn);
  return isbn && isValidIsbn(isbn) ? `urn:isbn:${isbn}` : `urn:uuid:${book.id}`;
}

/** Resumen de accesibilidad generado (o el del autor). */
export function accessibilitySummary(pub: PublicationMetadata, facts: EpubAccessibilityFacts, lang: string): string {
  if (pub.accessibilitySummary.trim()) return pub.accessibilitySummary.trim();
  const es = !lang || lang.toLowerCase().startsWith('es');
  if (es) {
    const parts = [
      'Publicación con texto adaptable (el lector puede cambiar tipo y tamaño de letra), índice navegable, títulos jerárquicos y orden de lectura lógico.',
      facts.hasImages
        ? (facts.allImagesHaveAlt ? 'Todas las imágenes tienen texto alternativo.' : 'Algunas imágenes no tienen texto alternativo.')
        : '',
      'Sin riesgos conocidos (destellos, movimiento ni sonido).',
    ];
    return parts.filter(Boolean).join(' ');
  }
  return [
    'Reflowable text, navigable table of contents, structured headings and logical reading order.',
    facts.hasImages ? (facts.allImagesHaveAlt ? 'All images have alternative text.' : 'Some images lack alternative text.') : '',
    'No known hazards.',
  ].filter(Boolean).join(' ');
}

/** Líneas de <metadata> (sin la etiqueta de apertura/cierre). */
export function epubMetadataLines(
  book: EpubBookInfo,
  pub: PublicationMetadata,
  facts: EpubAccessibilityFacts,
  modifiedIso: string,
): string[] {
  const lang = book.languageCode || 'es';
  const out: string[] = [
    `    <dc:identifier id="uid">${esc(epubIdentifier(book, pub))}</dc:identifier>`,
    `    <dc:title id="title">${esc(book.title)}</dc:title>`,
    '    <meta refines="#title" property="title-type">main</meta>',
  ];
  if (book.subtitle?.trim()) {
    out.push(`    <dc:title id="subtitle">${esc(book.subtitle.trim())}</dc:title>`);
    out.push('    <meta refines="#subtitle" property="title-type">subtitle</meta>');
  }
  if (book.authorName?.trim()) {
    out.push(`    <dc:creator id="creator">${esc(book.authorName.trim())}</dc:creator>`);
    out.push('    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>');
  }
  out.push(`    <dc:language>${esc(lang)}</dc:language>`);
  if (pub.publisher) out.push(`    <dc:publisher>${esc(pub.publisher)}</dc:publisher>`);
  if (pub.publicationDate && isValidPublicationDate(pub.publicationDate)) out.push(`    <dc:date>${esc(pub.publicationDate)}</dc:date>`);
  if (book.description?.trim()) out.push(`    <dc:description>${esc(book.description.trim())}</dc:description>`);
  for (const k of pub.keywords) out.push(`    <dc:subject>${esc(k)}</dc:subject>`);
  // La otra edición (impresa) como identificador relacionado
  const printIsbn = normalizeIsbn(pub.isbnPrint);
  if (printIsbn && isValidIsbn(printIsbn)) out.push(`    <dc:source>urn:isbn:${printIsbn}</dc:source>`);
  if (pub.seriesName) {
    out.push(`    <meta property="belongs-to-collection" id="series">${esc(pub.seriesName)}</meta>`);
    out.push('    <meta refines="#series" property="collection-type">series</meta>');
    if (/^\d+(\.\d+)?$/.test(pub.seriesNumber)) out.push(`    <meta refines="#series" property="group-position">${esc(pub.seriesNumber)}</meta>`);
  }
  // Accesibilidad
  out.push('    <meta property="schema:accessMode">textual</meta>');
  if (facts.hasImages) out.push('    <meta property="schema:accessMode">visual</meta>');
  out.push(`    <meta property="schema:accessModeSufficient">${facts.hasImages && !facts.allImagesHaveAlt ? 'textual,visual' : 'textual'}</meta>`);
  const features = ['structuralNavigation', 'tableOfContents', 'readingOrder', 'displayTransformability'];
  if (facts.hasImages && facts.allImagesHaveAlt) features.push('alternativeText');
  for (const f of features) out.push(`    <meta property="schema:accessibilityFeature">${f}</meta>`);
  out.push('    <meta property="schema:accessibilityHazard">none</meta>');
  out.push(`    <meta property="schema:accessibilitySummary">${esc(accessibilitySummary(pub, facts, lang))}</meta>`);
  out.push(`    <meta property="dcterms:modified">${modifiedIso}</meta>`);
  return out;
}
