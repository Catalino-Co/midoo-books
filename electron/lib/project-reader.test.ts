import { afterAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { expandProjectPattern, findProjectManifest, readProject } from './project-reader';

const root = mkdtempSync(join(tmpdir(), 'midoo-proyecto-'));
const w = (rel: string, text: string) => { mkdirSync(join(root, rel, '..'), { recursive: true }); writeFileSync(join(root, rel), text); };

w('libro.yaml', [
  'titulo: Prueba', 'autor: Autora', 'fuentes: fonts', 'diagramas: diagrams/diagramas.json',
  'portada: { imagen: portada.svg }',
  'contenido:', '  - portada', '  - indice', '  - archivo: caps/0*.md', '  - archivo: ../fuera.md',
  '  - titulo: Anexo A — Retos', '    archivos: retos/reto-*.md', '  - archivo: caps/no-existe.md',
].join('\n'));
w('caps/01-uno.md', '# Capítulo 1 — Uno\n\nTexto.');
w('caps/02-dos.md', '# Capítulo 2 — Dos\n\nTexto.');
w('caps/10-diez.md', '# Capítulo 10\n');
w('retos/reto-2.md', '## Reto 2');
w('retos/reto-10.md', '## Reto 10');
w('diagrams/diagramas.json', JSON.stringify([{ match: 'árbol', svg: 'arbol.svg', caption: 'Figura 1.1 — Árbol' }, { match: 'otro', svg: 'falta.svg', caption: '' }]));
w('diagrams/arbol.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');
w('fonts/source-serif-4-latin-ext-400-normal.woff', 'x');
w('fonts/source-serif-4-latin-400-normal.woff', 'x');
w('fonts/LICENSE', 'x');
w('portada.svg', '<svg xmlns="http://www.w3.org/2000/svg"/>');

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('project-reader', () => {
  it('encuentra libro.yaml en la carpeta', () => {
    expect(findProjectManifest(root)).toBe(join(root, 'libro.yaml'));
    expect(findProjectManifest(join(root, 'caps'))).toBeNull();
  });

  it('expande patrones en orden natural', () => {
    expect(expandProjectPattern(root, 'retos/reto-*.md')).toEqual(['retos/reto-2.md', 'retos/reto-10.md']);
    expect(expandProjectPattern(root, 'caps/0*.md')).toEqual(['caps/01-uno.md', 'caps/02-dos.md']);
    expect(expandProjectPattern(root, '../*.md')).toEqual([]);
  });

  it('lee textos, diagramas, fuentes y portada; avisa de lo que falta', () => {
    const b = readProject(root);
    expect(b.manifest.title).toBe('Prueba');
    expect(b.entryFiles[2]).toEqual(['caps/01-uno.md', 'caps/02-dos.md']);
    expect(b.entryFiles[4]).toEqual(['retos/reto-2.md', 'retos/reto-10.md']);
    expect(Object.keys(b.texts)).toHaveLength(4);
    expect(b.errors.join(' ')).toMatch(/fuera de la carpeta/);
    expect(b.warnings.join(' ')).toMatch(/no-existe\.md/);
    expect(b.warnings.join(' ')).toMatch(/falta\.svg/);
    expect(b.diagrams.find(d => d.file === 'arbol.svg')!.path).toBe(join(root, 'diagrams/arbol.svg'));
    // latin antes que latin-ext; LICENSE fuera
    expect(b.fontPaths.map(p => p.split('/').pop())).toEqual(['source-serif-4-latin-400-normal.woff', 'source-serif-4-latin-ext-400-normal.woff']);
    expect(b.coverPath).toBe(join(root, 'portada.svg'));
  });

  it('sin manifiesto o con YAML roto da un error claro', () => {
    expect(readProject(join(root, 'caps')).errors[0]).toMatch(/libro\.yaml/);
    const bad = mkdtempSync(join(tmpdir(), 'midoo-roto-'));
    writeFileSync(join(bad, 'libro.yaml'), 'titulo: [sin cerrar');
    expect(readProject(bad).errors[0]).toMatch(/no es YAML válido/);
    rmSync(bad, { recursive: true, force: true });
  });
});
