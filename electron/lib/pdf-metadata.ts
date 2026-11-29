/**
 * electron/lib/pdf-metadata.ts — metadatos del PDF exportado.
 *
 * Chromium (printToPDF) solo escribe el título de la página. Aquí se completan con
 * pdf-lib: título, autor, asunto, palabras clave, idioma, creador y fechas. La
 * estructura del PDF (páginas, fuentes, marcadores) se conserva tal cual.
 */

import { PDFDocument, PDFName, PDFString } from 'pdf-lib';

export interface PdfBookMetadata {
  title: string;
  author?: string;
  subject?: string;
  keywords?: string[];
  /** ISO 639-1 («es»). */
  language?: string;
}

export async function applyPdfMetadata(pdf: Uint8Array, meta: PdfBookMetadata): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  if (meta.title.trim()) {
    doc.setTitle(meta.title.trim(), { showInWindowTitleBar: true });
  }
  if (meta.author?.trim()) doc.setAuthor(meta.author.trim());
  if (meta.subject?.trim()) doc.setSubject(meta.subject.trim());
  if (meta.keywords?.length) doc.setKeywords(meta.keywords);
  doc.setCreator('MIDOO Books');
  doc.setProducer('MIDOO Books (Chromium)');
  const now = new Date();
  doc.setCreationDate(now);
  doc.setModificationDate(now);
  if (meta.language?.trim()) {
    doc.catalog.set(PDFName.of('Lang'), PDFString.of(meta.language.trim()));
  }
  return doc.save({ useObjectStreams: true });
}
