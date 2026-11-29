import { describe, expect, it } from 'vitest';
import {
  BARCODE_H_MM, BARCODE_MARGIN_MM, BARCODE_W_MM, COVER_BLEED_MM, contrastText, evenPages, inset,
  printCoverGeometry, rectInside, rectsOverlap, spineWidthMm,
} from './print-cover';
import { mergeSectionDecoration, parseSectionDecoration } from './page-decoration';

describe('cubierta KDP', () => {
  it('lomo según papel (KDP: 0,002252 / 0,0025 / 0,002347 in por página)', () => {
    expect(spineWidthMm(300, 'white')).toBeCloseTo(300 * 0.002252 * 25.4, 3);   // 17,16 mm
    expect(spineWidthMm(300, 'cream')).toBeCloseTo(300 * 0.0025 * 25.4, 3);     // 19,05 mm
    expect(spineWidthMm(300, 'color-premium')).toBeCloseTo(300 * 0.002347 * 25.4, 3);
    expect(spineWidthMm(301, 'white')).toBeCloseTo(302 * 0.002252 * 25.4, 3);   // impar → par
    expect(evenPages(131)).toBe(132);
  });

  it('hoja = sangrado + contraportada + lomo + portada + sangrado (6 × 9 in, 300 pp blanco)', () => {
    const g = printCoverGeometry(152.4, 228.6, 300, 'white');
    expect(COVER_BLEED_MM).toBeCloseTo(3.175, 3);
    // KDP: 0,125 + 6 + 0,6756 + 6 + 0,125 = 12,9256 in · 9 + 0,25 = 9,25 in
    expect(g.width / 25.4).toBeCloseTo(12.9256, 3);
    expect(g.height / 25.4).toBeCloseTo(9.25, 3);
    expect(g.front.x).toBeCloseTo(3.175 + 152.4 + g.spine, 3);
    expect(g.spineFontPt).toBeGreaterThanOrEqual(7);
  });

  it('zona del código de barras: 2 × 1,2 in a 0,25 in del lomo y del corte inferior', () => {
    const g = printCoverGeometry(127, 203.2, 200, 'cream');
    expect(g.barcode.w).toBeCloseTo(BARCODE_W_MM, 3);
    expect(g.barcode.h).toBeCloseTo(BARCODE_H_MM, 3);
    expect(g.back.x + g.back.w - (g.barcode.x + g.barcode.w)).toBeCloseTo(BARCODE_MARGIN_MM, 3);
    expect(g.back.y + g.back.h - (g.barcode.y + g.barcode.h)).toBeCloseTo(BARCODE_MARGIN_MM, 3);
  });

  it('sin texto en el lomo por debajo de 80 páginas o si no cabe 7 pt', () => {
    expect(printCoverGeometry(152.4, 228.6, 60, 'white').spineFontPt).toBe(0);
    expect(printCoverGeometry(152.4, 228.6, 80, 'white').spineFontPt).toBe(0); // 4,6 mm: no cabe
    expect(printCoverGeometry(152.4, 228.6, 140, 'white').spineFontPt).toBeGreaterThanOrEqual(7);
  });

  it('rectángulos y contraste', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    expect(rectsOverlap(a, { x: 9, y: 9, w: 5, h: 5 })).toBe(true);
    expect(rectsOverlap(a, { x: 10, y: 0, w: 5, h: 5 })).toBe(false);
    expect(rectInside({ x: 3.2, y: 3.2, w: 3, h: 3 }, inset(a, 3.175))).toBe(true);
    expect(contrastText('#13243A')).toBe('#FFFFFF');
    expect(contrastText('#F3E3B5')).toBe('#111111');
  });
});

describe('diseño de portada (ajustes de sección)', () => {
  it('posición y degradado sin pisar los demás ajustes', () => {
    const json = mergeSectionDecoration(JSON.stringify({ label: 'x' }), { background: 'inherit', textTone: 'light', coverTextPosition: 'bottom', coverScrim: 'bottom' });
    const d = parseSectionDecoration({ settingsJson: json });
    expect(d).toMatchObject({ textTone: 'light', coverTextPosition: 'bottom', coverScrim: 'bottom' });
    expect(JSON.parse(json!).label).toBe('x');
    // Sin esos campos al escribir: no se tocan
    const again = mergeSectionDecoration(json, { background: 'inherit', textTone: 'light' });
    expect(parseSectionDecoration({ settingsJson: again }).coverScrim).toBe('bottom');
    expect(parseSectionDecoration({ settingsJson: null })).toMatchObject({ coverTextPosition: 'top', coverScrim: 'none' });
  });
});
