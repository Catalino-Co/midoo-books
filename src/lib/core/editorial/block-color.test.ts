import { describe, expect, it } from 'vitest';
import { bookColorPalette, colorToPickerHex, normalizeColorValue } from './color-value';
import {
  blockSupportsColor,
  mergeBlockColorIntoMetadata,
  mergeLayoutIntoMetadata,
  parseBlockColor,
} from './block-layout';
import { resolveEffectiveBookStyleForBlock } from './book-styles';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';
import type { DocumentBlock } from '$lib/core/domain/block';

describe('normalizeColorValue', () => {
  it('normaliza hex a #RRGGBB en mayúsculas', () => {
    expect(normalizeColorValue('#e08a3c')).toBe('#E08A3C');
    expect(normalizeColorValue('e08a3c')).toBe('#E08A3C');
    expect(normalizeColorValue('#abc')).toBe('#AABBCC');
  });
  it('admite rgb()/hsl() y nombres; rechaza lo inseguro', () => {
    expect(normalizeColorValue('rgb(10, 20, 30)')).toBe('rgb(10, 20, 30)');
    expect(normalizeColorValue('Navy')).toBe('navy');
    expect(normalizeColorValue('')).toBeNull();
    expect(normalizeColorValue('red;background:url(x)')).toBeNull();
    expect(normalizeColorValue('"><script>')).toBeNull();
    expect(normalizeColorValue('#12345')).toBeNull();
  });
  it('solo da valor al selector nativo si es hex', () => {
    expect(colorToPickerHex('#abc')).toBe('#AABBCC');
    expect(colorToPickerHex('navy')).toBeNull();
  });
  it('la paleta no repite colores', () => {
    const p = bookColorPalette(['#e08a3c', '#E08A3C', null], { parts: { accent: '#E08A3C' } });
    expect(p.filter(c => c === '#E08A3C')).toHaveLength(1);
    expect(p).toContain('#FFFFFF');
  });
});

describe('color propio del bloque', () => {
  it('se guarda aparte del layout y sobrevive a mergeLayoutIntoMetadata', () => {
    let meta = mergeBlockColorIntoMetadata(null, '#e08a3c');
    expect(parseBlockColor(meta)).toBe('#E08A3C');
    meta = mergeLayoutIntoMetadata(meta, { textAlign: 'center', widthMode: 'full', emphasis: 'normal' });
    expect(parseBlockColor(meta)).toBe('#E08A3C');
    meta = mergeBlockColorIntoMetadata(meta, null);
    expect(parseBlockColor(meta)).toBeNull();
    expect(JSON.parse(meta!).layout.textAlign).toBe('center');
  });

  it('quitar el color de un bloque sin más metadata deja null', () => {
    expect(mergeBlockColorIntoMetadata(mergeBlockColorIntoMetadata(null, '#000'), null)).toBeNull();
  });

  it('manda sobre el color del estilo y el énfasis «Suave», solo en bloques de texto', () => {
    const block = (blockType: DocumentBlock['blockType'], metadataJson: string | null) =>
      ({ blockType, metadataJson, styleVariant: 'default' }) as Pick<DocumentBlock, 'blockType' | 'metadataJson' | 'styleVariant'>;
    const settings = DEFAULT_LAYOUT_SETTINGS;
    const section = { sectionType: 'CHAPTER' } as const;

    const own = mergeBlockColorIntoMetadata(
      JSON.stringify({ layout: { emphasis: 'muted' } }),
      '#E08A3C',
    );
    expect(resolveEffectiveBookStyleForBlock(settings, section, block('HEADING_4', own))?.color).toBe('#E08A3C');
    expect(resolveEffectiveBookStyleForBlock(settings, section, block('HEADING_4', null))?.color).not.toBe('#E08A3C');

    expect(blockSupportsColor('CODE')).toBe(false);
    expect(blockSupportsColor('PARAGRAPH')).toBe(true);
  });
});
