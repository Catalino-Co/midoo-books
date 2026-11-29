import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { parseMarkdownToBlockDrafts, stripPandocAttributes } from './markdown-to-blocks';
import { segmentMarkdownBookByH1 } from './markdown-book-import';
import { parseListMarkdown } from './list-model';

describe('parseMarkdownToBlockDrafts (marked)', () => {
  it('títulos 1–4 y atributos de pandoc', () => {
    const d = parseMarkdownToBlockDrafts('# Uno {.unnumbered}\n\n## Dos\n\n### Tres\n\n#### Cuatro');
    expect(d.map(x => [x.blockType, x.contentText])).toEqual([
      ['HEADING_1', 'Uno'], ['HEADING_2', 'Dos'], ['HEADING_3', 'Tres'], ['HEADING_4', 'Cuatro'],
    ]);
  });
  it('conserva el formato en línea del párrafo', () => {
    const d = parseMarkdownToBlockDrafts('Texto con **negrita**, *cursiva* y `código`.');
    expect(d).toEqual([{ blockType: 'PARAGRAPH', contentText: 'Texto con **negrita**, *cursiva* y `código`.' }]);
  });
  it('listas anidadas, numeradas y de casillas → un bloque Lista', () => {
    const d = parseMarkdownToBlockDrafts('1. uno\n2. dos\n   - a\n   - b\n\n- [ ] x\n- [x] y');
    expect(d.map(x => x.blockType)).toEqual(['LIST', 'LIST']);
    expect(parseListMarkdown(d[0]!.contentText).map(i => [i.level, i.kind, i.number ?? null, i.text]))
      .toEqual([[0, 'ordered', 1, 'uno'], [0, 'ordered', 2, 'dos'], [1, 'bullet', null, 'a'], [1, 'bullet', null, 'b']]);
    expect(parseListMarkdown(d[1]!.contentText).map(i => [i.kind, i.checked])).toEqual([['task', false], ['task', true]]);
  });
  it('código, cita, separador, salto y tabla', () => {
    const d = parseMarkdownToBlockDrafts('```sql\nSELECT 1;\n-- comentario\n```\n\n> cita\n\n---\n\n[[PAGE_BREAK]]\n\n| a | b |\n|---|---|\n| 1 | 2 |');
    expect(d.map(x => x.blockType)).toEqual(['CODE', 'QUOTE', 'SEPARATOR', 'PAGE_BREAK', 'TABLE']);
    expect(d[4]!.contentText).toBe('| a | b |\n| --- | --- |\n| 1 | 2 |');
    expect(d[0]!.contentText).toBe('SELECT 1;\n-- comentario');
    expect(JSON.parse(d[0]!.contentJson!)).toEqual({ language: 'sql', variant: 'code' });
  });
  it('variantes de código de pandoc', () => {
    const d = parseMarkdownToBlockDrafts('```{.sql .norun}\nCREATE ...\n```\n\n```{.sql .error}\nSELECT 1/0;\n```\n\n```text\n ?column?\n```');
    expect(d.map(x => JSON.parse(x.contentJson!))).toEqual([
      { language: 'sql', variant: 'norun' }, { language: 'sql', variant: 'error' }, { language: '', variant: 'output' },
    ]);
  });
  it('cajas ::: y nivel', () => {
    const d = parseMarkdownToBlockDrafts('::: nivel\nNivel: Intermedio\n:::\n\n::: cuidado\n**Ojo**: esto\n\n- a\n:::\n\nDespués');
    expect(d.map(x => [x.blockType, x.contentText])).toEqual([
      ['BADGE', 'Nivel: Intermedio'], ['CALLOUT', '**Ojo**: esto\n\n- a'], ['PARAGRAPH', 'Después'],
    ]);
    expect(JSON.parse(d[1]!.contentJson!)).toEqual({ kind: 'cuidado', label: '' });
    expect(JSON.parse(d[0]!.contentJson!)).toEqual({ shape: 'pill' });
  });
  it('::: dentro de un bloque de código no abre caja', () => {
    const d = parseMarkdownToBlockDrafts('```\n::: nota\n```');
    expect(d.map(x => x.blockType)).toEqual(['CODE']);
  });
  it('quita atributos de pandoc', () => {
    expect(stripPandocAttributes('Hola {.unnumbered #x}')).toBe('Hola');
  });
});

describe('segmentMarkdownBookByH1', () => {
  it('un # dentro de código no abre sección', () => {
    const s = segmentMarkdownBookByH1('# Uno\n\n```bash\n# comentario\n```\n\n# Dos {.unnumbered}');
    expect(s.map(x => x.title)).toEqual(['Uno', 'Dos']);
  });
});

// Capítulo real del libro técnico (prueba de humo opcional):
//   MIDOO_SAMPLE_CHAPTER=/ruta/09-indices-con-criterio.md npm test
const CAP = process.env.MIDOO_SAMPLE_CHAPTER ?? '';
describe.runIf(!!CAP && existsSync(CAP))('capítulo real', () => {
  it('importa el Capítulo 9 sin perder listas, código, cajas ni tablas', () => {
    const d = parseMarkdownToBlockDrafts(readFileSync(CAP, 'utf8'));
    const count = (t: string) => d.filter(x => x.blockType === t).length;
    expect(count('LIST')).toBeGreaterThan(10);
    expect(count('CODE')).toBeGreaterThan(40);
    expect(count('BADGE')).toBe(1);
    expect(d.filter(x => x.blockType.startsWith('HEADING')).some(x => x.contentText.includes('{.'))).toBe(false);
    expect(count('CALLOUT')).toBeGreaterThan(5);
    expect(count('TABLE')).toBeGreaterThan(0);
  });
});
