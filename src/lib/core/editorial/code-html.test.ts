import { describe, expect, it } from 'vitest';
import { codeBlockHtml, codeLinesHtml, resolveHighlightLanguage, splitHighlightedLines } from './code-html';
import { DEFAULT_CODE_CONFIG, codeContentFromFenceInfo, fenceInfoForCode, fittedCodeFontPt, parseCodeConfig } from './code-content';

describe('splitHighlightedLines', () => {
  it('cierra y reabre los span en cada salto de renglón', () => {
    const lines = splitHighlightedLines('a <span class="x">b\nc</span> d\ne');
    expect(lines).toEqual(['a <span class="x">b</span>', '<span class="x">c</span> d', 'e']);
  });
});

describe('codeLinesHtml', () => {
  const code = 'CREATE FUNCTION f()\nRETURNS int AS $$\n/* comentario\n   largo */\nSELECT 1;\n$$ LANGUAGE sql;';
  it('un renglón de HTML por renglón de código, con colores en línea', () => {
    const lines = codeLinesHtml(code, { language: 'sql', variant: 'code' }, DEFAULT_CODE_CONFIG);
    expect(lines.length).toBe(6);
    expect(lines[0]).toContain('style="color:#7FB8FF;font-weight:700"');
    // El comentario de dos renglones queda abierto/cerrado en cada uno.
    for (const l of [lines[2]!, lines[3]!]) {
      expect(l).toContain('<span style="color:#8DA1B5;font-style:italic">');
      expect((l.match(/<span/g) ?? []).length).toBe((l.match(/<\/span>/g) ?? []).length);
    }
  });
  it('la salida no se resalta y se escapa', () => {
    const lines = codeLinesHtml(' a <b> & c', { language: 'sql', variant: 'output' }, DEFAULT_CODE_CONFIG);
    expect(lines).toEqual([' a &lt;b&gt; &amp; c']);
  });
  it('tabuladores → 4 espacios', () => {
    expect(codeLinesHtml('\tx', { language: '', variant: 'code' }, DEFAULT_CODE_CONFIG)).toEqual(['    x']);
  });
});

describe('codeBlockHtml', () => {
  const style = { fontSize: 8, lineHeight: 1.4, textAlign: 'left', fontWeight: 400, fontFamily: null, letterSpacing: 0, textTransform: 'none', marginTop: 4, marginBottom: 6, color: null, maxWidth: null } as const;
  it('márgenes solo en los extremos del bloque', () => {
    const lines = ['a', 'b', 'c'];
    const mid = codeBlockHtml(lines, { variant: 'code', config: DEFAULT_CODE_CONFIG, style: { ...style }, fontPt: 8, start: 1, end: 2, total: 3 });
    expect(mid).toContain('margin-top:0pt');
    expect(mid).toContain('margin-bottom:0pt');
    expect((mid.match(/class="cl"/g) ?? []).length).toBe(1);
    const all = codeBlockHtml(lines, { variant: 'code', config: DEFAULT_CODE_CONFIG, style: { ...style }, fontPt: 8, start: 0, end: 3, total: 3 });
    expect(all).toContain('margin-top:4pt');
    expect(all).toContain('margin-bottom:6pt');
  });
  it('el atributo style de la caja queda entero aunque la familia lleve comillas', () => {
    const html = codeBlockHtml(['a'], { variant: 'code', config: DEFAULT_CODE_CONFIG, style: { ...style, fontFamily: '"Fira Code", monospace' }, fontPt: 8, start: 0, end: 1, total: 1 });
    const box = html.match(/^<div class="code code--code" style="([^"]*)">/)![1];
    expect(box).toContain("font-family:'Fira Code', monospace");
    expect(box).toContain('font-size:8pt');
  });
});

describe('configuración y variantes', () => {
  it('lenguajes y alias', () => {
    expect(resolveHighlightLanguage('SQL')).toBe('pgsql');
    expect(resolveHighlightLanguage('sh')).toBe('bash');
    expect(resolveHighlightLanguage('klingon')).toBeNull();
  });
  it('info de ``` → lenguaje y variante, y vuelta', () => {
    expect(codeContentFromFenceInfo('sql')).toEqual({ language: 'sql', variant: 'code' });
    expect(codeContentFromFenceInfo('{.sql .norun}')).toEqual({ language: 'sql', variant: 'norun' });
    expect(codeContentFromFenceInfo('{.sql .error}')).toEqual({ language: 'sql', variant: 'error' });
    expect(codeContentFromFenceInfo('text')).toEqual({ language: '', variant: 'output' });
    expect(fenceInfoForCode({ language: 'sql', variant: 'norun' })).toBe('{.sql .norun}');
  });
  it('cuerpo ajustado al ancho: 80 columnas', () => {
    const cfg = DEFAULT_CODE_CONFIG;
    // 7×10 in: caja de 142 mm − relleno ≈ 133 mm → 7,8 pt (apenas por debajo del rol).
    expect(fittedCodeFontPt(7.9, 133, cfg)).toBe(7.8);
    expect(fittedCodeFontPt(7.5, 133, cfg)).toBe(7.5);
    // A5: caja de 117 mm − relleno ≈ 108 mm → baja a ~6,4 → mínimo 6,5.
    expect(fittedCodeFontPt(7.9, 108, cfg)).toBe(6.5);
    expect(fittedCodeFontPt(7.9, 108, { ...cfg, fitColumns: 0 })).toBe(7.9);
  });
  it('config con valores fuera de rango', () => {
    expect(parseCodeConfig('{"theme":"x","fitColumns":999,"accent":"rojo"}')).toEqual({ ...DEFAULT_CODE_CONFIG, fitColumns: 200 });
  });
});
