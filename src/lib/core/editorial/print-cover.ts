/**
 * print-cover.ts — medidas de la cubierta de impresión para KDP (tapa blanda).
 *
 * Fuente: KDP «Create a Paperback Cover» y «Paperback Submission Guidelines».
 *   - Ancho = sangrado + contraportada + lomo + portada + sangrado; alto = sangrado + alto + sangrado.
 *   - Sangrado 0,125 in (3,2 mm) arriba, abajo y por fuera.
 *   - Lomo = páginas × 0,002252 in (blanco B/N y color estándar), × 0,0025 in (crema),
 *     × 0,002347 in (color premium).
 *   - Texto en el lomo: con 79–80 páginas o más, a 0,0625 in (1,6 mm) de los bordes del
 *     lomo; texto de portada y contraportada a 0,125 in (3,2 mm) del corte; cuerpo ≥ 7 pt.
 *   - Código de barras (lo pone KDP si no se aporta): 2 × 1,2 in, a ≥ 0,25 in del lomo y del
 *     corte, abajo en la contraportada; si hay texto o imágenes ahí, KDP rechaza la cubierta.
 *   - Mínimo 24 páginas.
 *
 * Todo en mm. TypeScript puro.
 */

export type PrintPaper = 'white' | 'cream' | 'color-standard' | 'color-premium';

export const PRINT_PAPERS: { id: PrintPaper; label: string; inchPerPage: number }[] = [
  { id: 'white', label: 'Blanco, tinta negra', inchPerPage: 0.002252 },
  { id: 'cream', label: 'Crema, tinta negra', inchPerPage: 0.0025 },
  { id: 'color-standard', label: 'Blanco, color estándar', inchPerPage: 0.002252 },
  { id: 'color-premium', label: 'Blanco, color premium', inchPerPage: 0.002347 },
];

export const MM_PER_INCH = 25.4;
export const COVER_BLEED_MM = 0.125 * MM_PER_INCH;          // 3,175
export const SPINE_TEXT_CLEARANCE_MM = 0.0625 * MM_PER_INCH; // 1,5875
export const COVER_SAFE_MM = 0.125 * MM_PER_INCH;           // 3,175
export const BARCODE_W_MM = 2 * MM_PER_INCH;                // 50,8
export const BARCODE_H_MM = 1.2 * MM_PER_INCH;              // 30,48
export const BARCODE_MARGIN_MM = 0.25 * MM_PER_INCH;        // 6,35
export const MIN_PAGES = 24;
export const MIN_PAGES_SPINE_TEXT = 80;
export const MIN_SPINE_FONT_PT = 7;
const PT_TO_MM = MM_PER_INCH / 72;

export interface Rect { x: number; y: number; w: number; h: number }

export interface PrintCoverGeometry {
  /** Páginas del interior usadas para el lomo (par: KDP completa con una en blanco). */
  pages: number;
  paper: PrintPaper;
  trimW: number;
  trimH: number;
  bleed: number;
  spine: number;
  /** Hoja completa con sangrado. */
  width: number;
  height: number;
  /** Paneles recortados (sin sangrado) en coordenadas de la hoja. */
  back: Rect;
  spineRect: Rect;
  front: Rect;
  /** Zona del código de barras en la contraportada. */
  barcode: Rect;
  /** Texto en el lomo: tamaño de letra (pt) o 0 si no cabe / no se permite. */
  spineFontPt: number;
}

export function spineWidthMm(pages: number, paper: PrintPaper): number {
  const p = PRINT_PAPERS.find(x => x.id === paper) ?? PRINT_PAPERS[0]!;
  return Math.round(evenPages(pages) * p.inchPerPage * MM_PER_INCH * 1000) / 1000;
}

/** KDP imprime pliegos: un interior impar lleva una página en blanco al final. */
export function evenPages(pages: number): number {
  const n = Math.max(0, Math.ceil(pages));
  return n % 2 ? n + 1 : n;
}

export function printCoverGeometry(trimW: number, trimH: number, interiorPages: number, paper: PrintPaper): PrintCoverGeometry {
  const pages = evenPages(interiorPages);
  const spine = spineWidthMm(pages, paper);
  const b = COVER_BLEED_MM;
  const back: Rect = { x: b, y: b, w: trimW, h: trimH };
  const spineRect: Rect = { x: b + trimW, y: b, w: spine, h: trimH };
  const front: Rect = { x: b + trimW + spine, y: b, w: trimW, h: trimH };
  const barcode: Rect = {
    x: back.x + back.w - BARCODE_MARGIN_MM - BARCODE_W_MM,
    y: back.y + back.h - BARCODE_MARGIN_MM - BARCODE_H_MM,
    w: BARCODE_W_MM,
    h: BARCODE_H_MM,
  };
  // Letra del lomo: la altura de la línea cabe entre los márgenes de 1,6 mm.
  const room = spine - 2 * SPINE_TEXT_CLEARANCE_MM;
  const fit = Math.min(16, Math.floor((room / PT_TO_MM / 1.15) * 2) / 2);
  const spineFontPt = pages >= MIN_PAGES_SPINE_TEXT && fit >= MIN_SPINE_FONT_PT ? fit : 0;
  return {
    pages, paper, trimW, trimH, bleed: b, spine,
    width: 2 * b + 2 * trimW + spine,
    height: 2 * b + trimH,
    back, spineRect, front, barcode, spineFontPt,
  };
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** Rectángulo dentro de otro con margen (zona segura de un panel). */
export function inset(r: Rect, m: number): Rect {
  return { x: r.x + m, y: r.y + m, w: Math.max(0, r.w - 2 * m), h: Math.max(0, r.h - 2 * m) };
}

/** ¿Está `inner` entero dentro de `outer`? (tolerancia de 0,2 mm por redondeo). */
export function rectInside(inner: Rect, outer: Rect, tol = 0.2): boolean {
  return inner.x >= outer.x - tol && inner.y >= outer.y - tol
    && inner.x + inner.w <= outer.x + outer.w + tol && inner.y + inner.h <= outer.y + outer.h + tol;
}

/** Color de texto legible sobre un fondo (#rrggbb). */
export function contrastText(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim());
  if (!m) return '#111111';
  const [r, g, b] = [m[1], m[2], m[3]].map(v => parseInt(v!, 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const L = 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  return L > 0.4 ? '#111111' : '#FFFFFF';
}
