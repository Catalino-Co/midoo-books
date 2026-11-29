/**
 * page-furniture.ts — cabecera (titulillo), folio y ornamento de pie.
 *
 * Se guardan en LayoutSettings.headerConfigJson / footerConfigJson.
 * El motor usa formatFolio() y resolveHeaderSource() para el texto; BookPage usa
 * la posición para alinear (centro o corte exterior: izquierda en par, derecha en impar).
 */

import { separatorOrnamentLabel, type SeparatorOrnament } from './separator-content';

export const FOLIO_STYLES = ['plain', 'dashes', 'dots', 'brackets'] as const;
export type FolioStyle = (typeof FOLIO_STYLES)[number];

export const FURNITURE_POSITIONS = ['center', 'outside'] as const;
export type FurniturePosition = (typeof FURNITURE_POSITIONS)[number];

export const HEADER_CONTENTS = ['section', 'book', 'alternate', 'label-title'] as const;
export type HeaderContent = (typeof HEADER_CONTENTS)[number];

export interface FooterConfig {
  folioStyle: FolioStyle;
  position: FurniturePosition;
  /** Ornamento centrado en el pie de cada página de texto ('none' = sin ornamento). */
  ornament: FooterOrnament;
}

export type FooterOrnament = 'none' | Exclude<SeparatorOrnament, 'space' | 'line' | 'accent'>;
export const FOOTER_ORNAMENTS: readonly FooterOrnament[] = ['none', 'laurel', 'flourish', 'diamond', 'asterism', 'dots'];

export function footerOrnamentLabel(o: FooterOrnament): string {
  return o === 'none' ? 'Sin ornamento' : separatorOrnamentLabel(o);
}

export interface HeaderConfig {
  content: HeaderContent;
  position: FurniturePosition;
  /** Versalitas/mayúsculas espaciadas, típico de titulillos. */
  uppercase: boolean;
  /** Sin cabecera en la primera página de cada sección (apertura de capítulo). */
  hideOnFirstPage: boolean;
}

export const DEFAULT_FOOTER_CONFIG: FooterConfig = { folioStyle: 'plain', position: 'center', ornament: 'none' };
export const DEFAULT_HEADER_CONFIG: HeaderConfig = { content: 'section', position: 'center', uppercase: true, hideOnFirstPage: false };

function pick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? v as T : fallback;
}

function parseObject(json: string | null | undefined): Record<string, unknown> {
  if (!json?.trim()) return {};
  try {
    const o = JSON.parse(json);
    return o && typeof o === 'object' && !Array.isArray(o) ? o as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

export function parseFooterConfig(json: string | null | undefined): FooterConfig {
  const o = parseObject(json);
  return {
    folioStyle: pick(o.folioStyle, FOLIO_STYLES, DEFAULT_FOOTER_CONFIG.folioStyle),
    position:   pick(o.position, FURNITURE_POSITIONS, DEFAULT_FOOTER_CONFIG.position),
    ornament:   pick(o.ornament, FOOTER_ORNAMENTS, DEFAULT_FOOTER_CONFIG.ornament),
  };
}

export function parseHeaderConfig(json: string | null | undefined): HeaderConfig {
  const o = parseObject(json);
  return {
    content:   pick(o.content, HEADER_CONTENTS, DEFAULT_HEADER_CONFIG.content),
    position:  pick(o.position, FURNITURE_POSITIONS, DEFAULT_HEADER_CONFIG.position),
    uppercase: typeof o.uppercase === 'boolean' ? o.uppercase : DEFAULT_HEADER_CONFIG.uppercase,
    hideOnFirstPage: typeof o.hideOnFirstPage === 'boolean' ? o.hideOnFirstPage : DEFAULT_HEADER_CONFIG.hideOnFirstPage,
  };
}

export function serializeFooterConfig(c: FooterConfig): string {
  return JSON.stringify({ folioStyle: c.folioStyle, position: c.position, ornament: c.ornament });
}

export function serializeHeaderConfig(c: HeaderConfig): string {
  return JSON.stringify({ content: c.content, position: c.position, uppercase: c.uppercase, hideOnFirstPage: c.hideOnFirstPage });
}

/** «7» → «— 7 —», «· 7 ·», «[ 7 ]». Usa espacios finos para que no se separen. */
export function formatFolio(label: string, style: FolioStyle): string {
  const thin = ' ';
  switch (style) {
    case 'dashes':   return `—${thin}${label}${thin}—`;
    case 'dots':     return `·${thin}${label}${thin}·`;
    case 'brackets': return `[${thin}${label}${thin}]`;
    default:         return label;
  }
}

export function folioStyleLabel(s: FolioStyle): string {
  return formatFolio('7', s) + (s === 'plain' ? ' (solo el número)' : '');
}

export function positionLabel(p: FurniturePosition): string {
  return p === 'outside' ? 'Corte exterior (izq. en pares, der. en impares)' : 'Centrado';
}

export function headerContentLabel(c: HeaderContent): string {
  switch (c) {
    case 'book':      return 'Título del libro';
    case 'alternate': return 'Alternado: libro en pares, capítulo en impares';
    case 'label-title': return 'Etiqueta a un lado y título al otro («CAPÍTULO 9 · Índices con criterio»)';
    default:          return 'Título del capítulo o sección';
  }
}

/** Texto del titulillo según configuración y lado de la página. */
export function resolveHeaderSource(
  cfg: HeaderConfig,
  side: 'left' | 'right',
  sectionTitle: string | null | undefined,
  bookTitle: string,
): string | null {
  const section = sectionTitle?.trim() || null;
  const book = bookTitle.trim() || null;
  switch (cfg.content) {
    case 'book':      return book ?? section;
    case 'alternate': return side === 'left' ? (book ?? section) : (section ?? book);
    default:          return section ?? book;
  }
}

/** Alineación CSS en la página según posición y lado. */
export function furnitureTextAlign(position: FurniturePosition, side: 'left' | 'right'): 'center' | 'left' | 'right' {
  if (position !== 'outside') return 'center';
  return side === 'left' ? 'left' : 'right';
}
