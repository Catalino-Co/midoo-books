import { describe, expect, it } from 'vitest';
import {
  listEnter, listIndent, listRemoveCurrentLine, listToNestedHtml, looksLikeListMarkdown,
  parseListMarkdown, serializeListMarkdown,
} from './list-model';

describe('parseListMarkdown', () => {
  it('viñetas con niveles y continuación de línea', () => {
    const items = parseListMarkdown('- uno\n  - dos\n    sigue\n- tres');
    expect(items).toEqual([
      { level: 0, kind: 'bullet', text: 'uno' },
      { level: 1, kind: 'bullet', text: 'dos sigue' },
      { level: 0, kind: 'bullet', text: 'tres' },
    ]);
  });
  it('numeradas: cuenta desde el primero y reinicia en cada sublista', () => {
    const items = parseListMarkdown('3. a\n1. b\n   1. b1\n   1. b2\n1. c\n   1. c1');
    expect(items.map(i => [i.level, i.number])).toEqual([[0, 3], [0, 4], [1, 1], [1, 2], [0, 5], [1, 1]]);
  });
  it('casillas', () => {
    const items = parseListMarkdown('- [ ] pendiente\n- [x] hecho');
    expect(items.map(i => [i.kind, i.checked, i.text])).toEqual([['task', false, 'pendiente'], ['task', true, 'hecho']]);
  });
  it('sangría de 4 espacios (estilo pandoc) también anida', () => {
    const items = parseListMarkdown('1.  Primero\n    - detalle\n2.  Segundo');
    expect(items.map(i => [i.level, i.kind, i.text])).toEqual([[0, 'ordered', 'Primero'], [1, 'bullet', 'detalle'], [0, 'ordered', 'Segundo']]);
  });
  it('ida y vuelta', () => {
    const src = '- a\n  1. b\n  2. c\n- [x] d';
    expect(serializeListMarkdown(parseListMarkdown(src))).toBe(src);
  });
  it('detecta listas', () => {
    expect(looksLikeListMarkdown('- a')).toBe(true);
    expect(looksLikeListMarkdown('1) a')).toBe(true);
    expect(looksLikeListMarkdown('Texto normal')).toBe(false);
  });
});

describe('listToNestedHtml', () => {
  it('anida dentro del <li> y cambia de tipo de lista', () => {
    const html = listToNestedHtml(parseListMarkdown('- a\n  1. b\n- c\n1. d'), t => t);
    expect(html).toBe('<ul><li>a<ol><li>b</li></ol></li><li>c</li></ul><ol start="1"><li>d</li></ol>'.replace(' start="1"', ''));
  });
});

describe('editor de listas', () => {
  it('Enter continúa la marca y numera', () => {
    expect(listEnter('1. uno', 6)).toEqual({ value: '1. uno\n2. ', caret: 10 });
    expect(listEnter('- [x] a', 7)).toEqual({ value: '- [x] a\n- [ ] ', caret: 14 });
    expect(listEnter('  - a', 5)).toEqual({ value: '  - a\n  - ', caret: 10 });
  });
  it('Enter en un elemento vacío sale de la lista', () => {
    expect(listEnter('- a\n- ', 6)).toBeNull();
    expect(listRemoveCurrentLine('- a\n- ', 6)).toEqual({ value: '- a', caret: 3 });
  });
  it('Tab y Mayús+Tab', () => {
    expect(listIndent('- a\n- b', 6, false)).toEqual({ value: '- a\n  - b', caret: 8 });
    expect(listIndent('- a\n  - b', 8, true)).toEqual({ value: '- a\n- b', caret: 6 });
  });
});
