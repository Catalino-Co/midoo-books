import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEPARATOR_ACCENT,
  FALLBACK_ACCENT_COLOR,
  parseSeparatorContent,
  separatorAccentBarCss,
  separatorAccentColor,
  separatorAccentOf,
  separatorBlockHeightPx,
  separatorHeightPx,
  separatorOrnamentLabel,
  serializeSeparatorContent,
} from './separator-content';
import { FOOTER_ORNAMENTS } from './page-furniture';

describe('filete de acento', () => {
  it('ida y vuelta con su configuración', () => {
    const json = serializeSeparatorContent({
      ornament: 'accent',
      accent: { color: '#e08a3c', thicknessPt: 2.5, widthMm: 30, align: 'center', spaceAbovePt: 12, spaceBelowPt: 18 },
    });
    const c = parseSeparatorContent(json);
    expect(c.ornament).toBe('accent');
    expect(c.accent).toEqual({ color: '#E08A3C', thicknessPt: 2.5, widthMm: 30, align: 'center', spaceAbovePt: 12, spaceBelowPt: 18 });
  });

  it('sin configuración usa los valores por defecto; los fuera de rango se ajustan', () => {
    expect(separatorAccentOf(parseSeparatorContent('{"ornament":"accent"}'))).toEqual(DEFAULT_SEPARATOR_ACCENT);
    const c = parseSeparatorContent('{"ornament":"accent","accent":{"thicknessPt":99,"widthMm":1,"align":"x","color":"red;x"}}');
    expect(c.accent).toMatchObject({ thicknessPt: 12, widthMm: 5, align: 'left', color: null });
  });

  it('los demás ornamentos no cambian', () => {
    expect(serializeSeparatorContent({ ornament: 'line' })).toBeNull();
    expect(parseSeparatorContent(serializeSeparatorContent({ ornament: 'asterism' })).accent).toBeUndefined();
    expect(separatorBlockHeightPx({ ornament: 'flourish' })).toBe(separatorHeightPx('flourish'));
  });

  it('su alto = espacio arriba + grosor + espacio abajo (px a 96 dpi)', () => {
    const c = { ornament: 'accent' as const, accent: { ...DEFAULT_SEPARATOR_ACCENT, thicknessPt: 3, spaceAbovePt: 9, spaceBelowPt: 12 } };
    expect(separatorBlockHeightPx(c)).toBe(Math.ceil(24 * 96 / 72));
  });

  it('color: el propio, si no el acento del libro, si no el de reserva', () => {
    const a = { ...DEFAULT_SEPARATOR_ACCENT };
    expect(separatorAccentColor({ ...a, color: '#112233' }, '#C8642A')).toBe('#112233');
    expect(separatorAccentColor(a, '#c8642a')).toBe('#C8642A');
    expect(separatorAccentColor(a, null)).toBe(FALLBACK_ACCENT_COLOR);
  });

  it('CSS de la barra: borde (sale al imprimir), ancho tope 100 % y alineación', () => {
    const left = separatorAccentBarCss({ ...DEFAULT_SEPARATOR_ACCENT, align: 'left' }, '#E08A3C');
    expect(left).toContain('border-top:3pt solid #E08A3C');
    expect(left).toContain('max-width:100%');
    expect(left).toContain('margin:0 auto 0 0');
    expect(separatorAccentBarCss({ ...DEFAULT_SEPARATOR_ACCENT, align: 'right' })).toContain('margin:0 0 0 auto');
    expect(separatorAccentBarCss({ ...DEFAULT_SEPARATOR_ACCENT, align: 'center' })).toContain('margin:auto');
  });

  it('tiene nombre y no aparece como ornamento del pie de página', () => {
    expect(separatorOrnamentLabel('accent')).toBe('Filete de acento');
    expect(FOOTER_ORNAMENTS as readonly string[]).not.toContain('accent');
  });
});
