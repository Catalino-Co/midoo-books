import { describe, expect, it } from 'vitest';
import { breakCutCandidates, hyphenateSpanish, isValidBreakAt, SOFT_HYPHEN } from './hyphenation';

const S = SOFT_HYPHEN;

describe('isValidBreakAt', () => {
  it('acepta cortes tras espacio, guion blando o guion', () => {
    expect(isValidBreakAt('hola mundo', 5)).toBe(true);
    expect(isValidBreakAt(`en${S}cap`, 3)).toBe(true);
    expect(isValidBreakAt('anti-patrón', 5)).toBe(true);
  });
  it('rechaza cortes en mitad de una sílaba', () => {
    expect(isValidBreakAt('encapsular', 6)).toBe(false);
  });
});

describe('breakCutCandidates', () => {
  // «en­cap­su­lar»: el DOM devolvió el inicio de línea en «encaps|ular».
  const text = `no es "${hyphenateSpanish('encapsular')}" lógica`;
  const word = hyphenateSpanish('encapsular');
  const cutInside = text.indexOf(word) + word.indexOf('s') + 1; // después de la «s»

  it('el texto de prueba trae guiones blandos', () => {
    expect(word.split(S).length).toBeGreaterThan(2);
  });

  it('propone primero el corte válido más cercano (a igual distancia, hacia atrás)', () => {
    // «encap­s|u­lar»: atrás queda a 1 carácter, adelante a 2.
    const c = breakCutCandidates(text, cutInside);
    expect(c.length).toBe(2);
    expect(text[c[0]! - 1]).toBe(S);
    expect(c[0]!).toBe(cutInside - 1);
    expect(text[c[1]! - 1]).toBe(S);
    expect(c[1]!).toBeGreaterThan(cutInside);
  });

  it('«presentac|ión» → «presenta-|ción»', () => {
    const t = `la ${hyphenateSpanish('presentación')} final`;
    const w = hyphenateSpanish('presentación');
    const cut = t.indexOf(w) + w.indexOf('ci') + 1; // después de la «c»
    expect(breakCutCandidates(t, cut)[0]).toBe(cut - 1);
  });

  it('devuelve el mismo corte si ya es válido', () => {
    expect(breakCutCandidates('hola mundo', 5)).toEqual([5]);
  });

  it('sin guiones blandos retrocede al espacio anterior', () => {
    const t = 'una palabra larguísima';
    expect(breakCutCandidates(t, 15)).toEqual([12]);
  });
});
