import { describe, expect, it } from 'vitest';
import {
  inlinePlainText, mapInlineText, parseInline, renderInlineHtml, sliceInline, safeHref,
} from './inline-markdown';

describe('parseInline', () => {
  it('texto sin marcas', () => {
    expect(parseInline('hola mundo')).toEqual([{ text: 'hola mundo' }]);
  });
  it('negrita, cursiva y código', () => {
    expect(parseInline('a **b** *c* _d_ `e*f`')).toEqual([
      { text: 'a ' }, { text: 'b', strong: true }, { text: ' ' }, { text: 'c', em: true },
      { text: ' ' }, { text: 'd', em: true }, { text: ' ' }, { text: 'e*f', code: true },
    ]);
  });
  it('anidado: negrita con cursiva y código dentro', () => {
    expect(parseInline('**uno *dos* `tres`**')).toEqual([
      { text: 'uno ', strong: true }, { text: 'dos', strong: true, em: true }, { text: ' ', strong: true },
      { text: 'tres', strong: true, code: true },
    ]);
  });
  it('triple asterisco = negrita + cursiva', () => {
    expect(parseInline('***x***')).toEqual([{ text: 'x', strong: true, em: true }]);
  });
  it('guion bajo entre letras no es cursiva', () => {
    expect(inlinePlainText('usa p_orden_id y v_total_x')).toBe('usa p_orden_id y v_total_x');
    expect(parseInline('usa p_orden_id')).toEqual([{ text: 'usa p_orden_id' }]);
  });
  it('asteriscos sueltos y multiplicaciones quedan literales', () => {
    expect(inlinePlainText('2 * 3 * 4')).toBe('2 * 3 * 4');
    expect(inlinePlainText('SELECT * FROM t')).toBe('SELECT * FROM t');
    expect(inlinePlainText('**sin cerrar')).toBe('**sin cerrar');
  });
  it('escapes', () => {
    expect(inlinePlainText('\\*literal\\* y \\`x\\`')).toBe('*literal* y `x`');
  });
  it('código con comillas invertidas dentro', () => {
    expect(parseInline('`` a`b ``')).toEqual([{ text: 'a`b', code: true }]);
  });
  it('enlaces', () => {
    expect(parseInline('ver [la **doc**](https://x.org/a)')).toEqual([
      { text: 'ver ' }, { text: 'la ', href: 'https://x.org/a' }, { text: 'doc', strong: true, href: 'https://x.org/a' },
    ]);
  });
});

describe('renderInlineHtml', () => {
  it('escapa HTML y envuelve marcas', () => {
    const h = renderInlineHtml('a < b & **c** `<d>`', { bare: true });
    expect(h).toBe('a &lt; b &amp; <strong>c</strong> <code>&lt;d&gt;</code>');
  });
  it('no deja pasar enlaces javascript:', () => {
    expect(renderInlineHtml('[x](javascript:alert(1))', { bare: true })).not.toContain('<a');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('https://postgresql.org')).toBe('https://postgresql.org');
  });
});

describe('sliceInline', () => {
  const src = 'Antes **negrita larga** y `codigo` final';
  const plain = inlinePlainText(src);
  it('cada trozo es Markdown equilibrado y juntos dan el texto visible', () => {
    for (let cut = 0; cut <= plain.length; cut++) {
      const a = sliceInline(src, 0, cut);
      const b = sliceInline(src, cut);
      expect(inlinePlainText(a) + inlinePlainText(b)).toBe(plain);
    }
  });
  it('corta dentro de la negrita sin dejarla abierta', () => {
    const cut = plain.indexOf('larga');
    expect(sliceInline(src, 0, cut)).toBe('Antes **negrita** ');
    expect(sliceInline(src, cut)).toBe('**larga** y `codigo` final');
  });
  it('sin marcas = slice normal', () => {
    expect(sliceInline('hola mundo', 2, 6)).toBe('la m');
  });
});

describe('mapInlineText', () => {
  it('transforma el texto pero no el código', () => {
    expect(mapInlineText('abc `abc` **abc**', t => t.toUpperCase())).toBe('ABC `abc` **ABC**');
  });
});

describe('estilos en línea', () => {
  it('el CSS del código en línea no rompe el atributo style', () => {
    const h = renderInlineHtml('a `b`');
    const m = h.match(/<code style="([^"]*)">/);
    expect(m).not.toBeNull();
    expect(m![1]).toContain("font-family:'JetBrains Mono'");
  });
});
