/**
 * publication-metadata.ts — datos de publicación del libro (book_projects.publication_json, v18).
 *
 * Van al EPUB (OPF), al PDF (metadatos) y al DOCX. El ISBN se valida (ISBN-10/13 con
 * dígito de control) pero se guarda tal cual lo escribe el autor; al exportar se usa
 * normalizado (solo dígitos y X).
 */

export interface PublicationMetadata {
  /** ISBN del ebook. */
  isbn: string;
  /** ISBN de la edición impresa (va al PDF de impresión). */
  isbnPrint: string;
  publisher: string;
  /** Fecha de publicación AAAA-MM-DD (o AAAA). */
  publicationDate: string;
  /** Edición: «Primera edición», «2.ª edición»… */
  edition: string;
  seriesName: string;
  /** Número dentro de la serie (texto: «1», «2.5»). */
  seriesNumber: string;
  keywords: string[];
  /** Resumen de accesibilidad propio; vacío = se genera uno según el contenido. */
  accessibilitySummary: string;
}

export const EMPTY_PUBLICATION_METADATA: PublicationMetadata = {
  isbn: '', isbnPrint: '', publisher: '', publicationDate: '', edition: '',
  seriesName: '', seriesNumber: '', keywords: [], accessibilitySummary: '',
};

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

export function parsePublicationMetadata(json: string | null | undefined): PublicationMetadata {
  let o: Record<string, unknown> = {};
  if (json?.trim()) {
    try {
      const v = JSON.parse(json) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
    } catch { /* vacío */ }
  }
  const kw = Array.isArray(o.keywords)
    ? (o.keywords as unknown[]).map(k => str(k, 80)).filter(Boolean)
    : typeof o.keywords === 'string' ? splitKeywords(o.keywords) : [];
  return {
    isbn: str(o.isbn, 40),
    isbnPrint: str(o.isbnPrint, 40),
    publisher: str(o.publisher, 200),
    publicationDate: str(o.publicationDate, 20),
    edition: str(o.edition, 100),
    seriesName: str(o.seriesName, 200),
    seriesNumber: str(o.seriesNumber, 20),
    keywords: kw.slice(0, 30),
    accessibilitySummary: str(o.accessibilitySummary, 1000),
  };
}

export function serializePublicationMetadata(m: PublicationMetadata): string | null {
  const clean: Partial<PublicationMetadata> = {};
  for (const [k, v] of Object.entries(m) as [keyof PublicationMetadata, PublicationMetadata[keyof PublicationMetadata]][]) {
    if (Array.isArray(v) ? v.length : String(v).trim()) (clean as Record<string, unknown>)[k] = v;
  }
  return Object.keys(clean).length ? JSON.stringify(clean) : null;
}

/** «postgresql, funciones; índices» → ['postgresql', 'funciones', 'índices']. */
export function splitKeywords(text: string): string[] {
  return text.split(/[,;\n]/).map(s => s.trim()).filter(Boolean).slice(0, 30);
}

/** Solo dígitos (y X final): «978-84-376-0494-7» → «9788437604947». */
export function normalizeIsbn(isbn: string): string {
  return isbn.toUpperCase().replace(/[^0-9X]/g, '');
}

/** ¿ISBN-10 o ISBN-13 con dígito de control correcto? Vacío cuenta como válido. */
export function isValidIsbn(isbn: string): boolean {
  const s = normalizeIsbn(isbn);
  if (!s) return true;
  if (/^\d{13}$/.test(s)) {
    const sum = s.split('').reduce((acc, d, i) => acc + Number(d) * (i % 2 ? 3 : 1), 0);
    return sum % 10 === 0;
  }
  if (/^\d{9}[\dX]$/.test(s)) {
    const sum = s.split('').reduce((acc, d, i) => acc + (d === 'X' ? 10 : Number(d)) * (10 - i), 0);
    return sum % 11 === 0;
  }
  return false;
}

/** Fecha válida para dc:date (AAAA, AAAA-MM o AAAA-MM-DD). */
export function isValidPublicationDate(d: string): boolean {
  return !d || /^\d{4}(-\d{2}(-\d{2})?)?$/.test(d.trim());
}
