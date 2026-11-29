/**
 * color-value.ts — normalización de colores escritos por el usuario.
 *
 * Se usa en Estilos (color de cada rol) y en el color propio de un bloque.
 * Solo admite formas seguras para ir dentro de style="…" (PDF, vista previa, EPUB):
 *   - hex: #RGB, #RRGGBB (o RRGGBB sin #) → se guarda como #RRGGBB en mayúsculas.
 *   - rgb()/rgba()/hsl()/hsla() con números, comas, % y barras.
 *   - nombres CSS (red, navy…).
 */

const HEX_WITH_HASH = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const HEX6_NO_HASH  = /^([0-9a-f]{6})$/i;
const COLOR_FUNC    = /^(rgba?|hsla?)\(\s*[0-9.,%\s/+-]+\)$/i;
const NAMED         = /^[a-z]{3,24}$/i;

function expandHex(h: string): string {
  const x = h.length === 3 ? h.split('').map(c => c + c).join('') : h;
  return `#${x.toUpperCase()}`;
}

/** Color válido normalizado, o null si está vacío o no es un color admitido. */
export function normalizeColorValue(raw: string | null | undefined): string | null {
  const v = (raw ?? '').trim();
  if (!v) return null;
  const hex = HEX_WITH_HASH.exec(v) ?? HEX6_NO_HASH.exec(v);
  if (hex) return expandHex(hex[1]);
  if (COLOR_FUNC.test(v)) return v.replace(/\s+/g, ' ').toLowerCase();
  if (NAMED.test(v)) return v.toLowerCase();
  return null;
}

/** #RRGGBB para <input type="color">, o null si el color no es hexadecimal. */
export function colorToPickerHex(c: string | null | undefined): string | null {
  const n = normalizeColorValue(c);
  return n && n.startsWith('#') ? n : null;
}

/** Colores distintos (normalizados) en el orden en que aparecen; para la paleta rápida. */
export function collectColorPalette(colors: (string | null | undefined)[], max = 12): string[] {
  const out: string[] = [];
  for (const c of colors) {
    const n = normalizeColorValue(c);
    if (n && !out.includes(n)) out.push(n);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Paleta rápida del libro: colores ya usados en los estilos y los acentos de
 * Maqueta (títulos partidos, Partes, tablas), más blanco y tinta.
 * Recibe los valores sueltos para no depender de book-styles/components-config.
 */
export function bookColorPalette(
  styleColors: (string | null | undefined)[],
  components?: {
    headings?: { labelColor?: string };
    parts?: { accent?: string; background?: string; labelColor?: string };
    table?: { headerBackground?: string };
  } | null,
): string[] {
  return collectColorPalette([
    ...styleColors,
    components?.headings?.labelColor,
    components?.parts?.accent,
    components?.parts?.labelColor,
    components?.parts?.background,
    components?.table?.headerBackground,
    '#FFFFFF',
    '#1A1A22',
  ], 14);
}
