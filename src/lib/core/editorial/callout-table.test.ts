import { describe, expect, it } from 'vitest';
import { calloutHtml, parseCalloutBody, parseCalloutContent } from './callout-html';
import { columnWidths, parseTableMarkdown, serializeTableMarkdown, tableHtml, parseTableContent } from './table-html';
import { DEFAULT_COMPONENTS_CONFIG, calloutStyleFor, parseComponentsConfig } from './components-config';
import { applyFigureNumbering, sectionNumberFromTitle } from './figure-numbering';
import { buildDefaultBookStyles } from './book-styles';
import { DEFAULT_CODE_CONFIG } from './code-content';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';

const styles = buildDefaultBookStyles(DEFAULT_LAYOUT_SETTINGS);

describe('parseCalloutBody', () => {
  it('párrafos, lista pegada al párrafo y código', () => {
    const parts = parseCalloutBody('**Qué vas a aprender**\n- uno\n- dos\n\nOtro párrafo\nsigue.\n\n```sql\nSELECT 1;\n```');
    expect(parts.map(p => p.type)).toEqual(['p', 'list', 'p', 'code']);
    expect(parts[2]).toEqual({ type: 'p', text: 'Otro párrafo sigue.' });
  });
});

describe('calloutHtml', () => {
  const parts = parseCalloutBody('Uno\n\nDos\n\nTres');
  const base = { config: DEFAULT_COMPONENTS_CONFIG, style: styles.CALLOUT, bookStyles: styles, codeConfig: DEFAULT_CODE_CONFIG, codeFontPt: 8, labelFontFamily: null };
  it('etiqueta del tipo solo en el primer trozo', () => {
    const c = parseCalloutContent('{"kind":"cuidado"}');
    const a = calloutHtml(parts, c, { ...base, start: 0, end: 2 });
    const b = calloutHtml(parts, c, { ...base, start: 2, end: 3 });
    expect(a).toContain('CUIDADO');
    expect(b).not.toContain('co-label');
    expect((a.match(/class="cp"/g) ?? []).length).toBe(2);
  });
  it('tipo desconocido usa el aspecto de nota con su nombre', () => {
    expect(calloutStyleFor(DEFAULT_COMPONENTS_CONFIG, 'Truco').label).toBe('TRUCO');
  });
});

describe('tablas', () => {
  const md = '| Forma | Ejemplo | Uso |\n|---|:---:|---:|\n| Tabla | `RETURNS TABLE` | contrato |\n| Sin valor | `RETURNS void` | efectos |';
  it('lee cabecera, alineación y filas', () => {
    const t = parseTableMarkdown(md);
    expect(t.header).toEqual(['Forma', 'Ejemplo', 'Uso']);
    expect(t.align).toEqual(['left', 'center', 'right']);
    expect(t.rows.length).toBe(2);
    expect(parseTableMarkdown(serializeTableMarkdown(t))).toEqual(t);
  });
  it('anchos fijos que suman 100 % y cabecera repetida en cada trozo', () => {
    const t = parseTableMarkdown(md);
    const w = columnWidths(t);
    expect(Math.round(w.reduce((a, b) => a + b, 0))).toBe(100);
    const frag = tableHtml(t, { config: DEFAULT_COMPONENTS_CONFIG, style: styles.TABLE, content: parseTableContent(null), labelFontFamily: null, start: 1, end: 2 });
    expect(frag).toContain('<th');
    expect((frag.match(/<tr>/g) ?? []).length).toBe(2); // cabecera + 1 fila
    expect(frag).toContain('table-layout:fixed');
  });
});

describe('figuras numeradas', () => {
  it('número de capítulo desde el título', () => {
    expect(sectionNumberFromTitle('Capítulo 9 — Índices')).toBe('9');
    expect(sectionNumberFromTitle('Anexo B — Laboratorios')).toBe('B');
    expect(sectionNumberFromTitle('Prólogo')).toBeNull();
  });
  it('«Figura 9.1 — …» en orden de lectura', () => {
    const cfg = parseComponentsConfig('{"figures":{"numbering":"chapter"}}');
    const sec = { id: 's9', bookId: 'b', sectionType: 'CHAPTER', title: 'Capítulo 9 — Índices', orderIndex: 0, includeInToc: true, startOnRightPage: false, settingsJson: null, createdAt: '', updatedAt: '' } as any;
    const img = (id: string, caption: string, o: number) => ({ id, sectionId: 's9', blockType: 'IMAGE', orderIndex: o, contentText: '', contentJson: JSON.stringify({ assetId: 'a', caption }), styleVariant: 'default', includeInToc: false, keepTogether: false, pageBreakBefore: false, pageBreakAfter: false, metadataJson: null, createdAt: '', updatedAt: '' }) as any;
    const out = applyFigureNumbering([sec], { s9: [img('1', 'B-tree', 0), img('2', 'Compuestos', 1)] }, cfg);
    expect(out.s9!.map(b => JSON.parse(b.contentJson!).caption)).toEqual(['Figura 9.1 — B-tree', 'Figura 9.2 — Compuestos']);
  });
});
