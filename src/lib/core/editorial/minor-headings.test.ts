import { describe, expect, it } from 'vitest';
import { parseMarkdownToBlockDrafts } from './markdown-to-blocks';
import { blockToMarkdown } from './blocks-to-markdown';
import {
  BOOK_STYLE_ROLE_CATALOG,
  resolveBookStyleRoleForBlock,
  resolveBookStyles,
  serializeBookStyles,
  buildDefaultBookStyles,
} from './book-styles';
import { textBlockTag } from './block-render-css';
import { ALL_BLOCK_TYPES, blockShowsIncludeInToc } from './block-type-catalog';
import { blockSupportsColor } from './block-layout';
import { normalizeBlockType, type DocumentBlock } from '$lib/core/domain/block';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';

const block = (blockType: DocumentBlock['blockType'], contentText = 'Texto') =>
  ({ blockType, contentText, contentJson: null, metadataJson: null, styleVariant: 'default' }) as unknown as DocumentBlock;

describe('H5 y H6', () => {
  it('el importador Markdown distingue #####, ###### (y ya no los aplana a H4)', () => {
    const types = parseMarkdownToBlockDrafts('#### Cuatro\n\n##### Cinco\n\n###### Seis\n').map(d => d.blockType);
    expect(types).toEqual(['HEADING_4', 'HEADING_5', 'HEADING_6']);
  });

  it('exporta a Markdown con su nivel', () => {
    expect(blockToMarkdown(block('HEADING_5', 'Cinco'))).toBe('##### Cinco');
    expect(blockToMarkdown(block('HEADING_6', 'Seis'))).toBe('###### Seis');
  });

  it('son tipos de bloque completos: catálogo, etiqueta, rol, índice y color', () => {
    expect(ALL_BLOCK_TYPES).toContain('HEADING_5');
    expect(ALL_BLOCK_TYPES).toContain('HEADING_6');
    expect(normalizeBlockType('heading_5')).toBe('HEADING_5');
    expect(textBlockTag('HEADING_5')).toBe('h5');
    expect(textBlockTag('HEADING_6')).toBe('h6');
    expect(resolveBookStyleRoleForBlock('CHAPTER', block('HEADING_6'))).toBe('HEADING_6');
    expect(blockShowsIncludeInToc('HEADING_5')).toBe(true);
    expect(blockSupportsColor('HEADING_6')).toBe(true);
    expect(BOOK_STYLE_ROLE_CATALOG.map(r => r.role)).toEqual(expect.arrayContaining(['HEADING_5', 'HEADING_6']));
  });

  it('un libro con estilos guardados sin H5/H6 los deriva de su H4', () => {
    const stylesJson = JSON.stringify({
      HEADING_4: { fontSize: 10, fontFamily: 'Inter, sans-serif', color: '#1F3A5F', textAlign: 'center', fontWeight: 700 },
    });
    const s = resolveBookStyles({ ...DEFAULT_LAYOUT_SETTINGS, stylesJson });
    for (const r of ['HEADING_5', 'HEADING_6'] as const) {
      expect(s[r].fontFamily).toBe('Inter, sans-serif');
      expect(s[r].color).toBe('#1F3A5F');
      expect(s[r].textAlign).toBe('center');
      expect(s[r].fontSize).toBeLessThan(10);
    }
    expect(s.HEADING_6.textTransform).toBe('uppercase');
    expect(s.HEADING_5.textTransform).toBe('none');
  });

  it('si el usuario guarda un H5 propio, se respeta', () => {
    const styles = buildDefaultBookStyles(DEFAULT_LAYOUT_SETTINGS);
    styles.HEADING_5 = { ...styles.HEADING_5, fontSize: 14, color: '#E08A3C' };
    const s = resolveBookStyles({ ...DEFAULT_LAYOUT_SETTINGS, stylesJson: serializeBookStyles(styles) });
    expect(s.HEADING_5.fontSize).toBe(14);
    expect(s.HEADING_5.color).toBe('#E08A3C');
  });
});
