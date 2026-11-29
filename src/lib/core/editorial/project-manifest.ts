/**
 * project-manifest.ts — manifiesto `libro.yaml` de un proyecto de libro.
 *
 * Un proyecto es una carpeta con los Markdown del libro y un `libro.yaml` que dice el
 * orden, las Partes, la portada, las fuentes y los diagramas (lo que en la herramienta
 * del autor estaba fijo en build.py). El proceso main lee la carpeta y este módulo
 * normaliza el YAML ya parseado; el renderer convierte el resultado en secciones
 * (project-import.ts).
 *
 * TypeScript puro y sin alias `$lib`: lo importan el main (Node) y el renderer.
 *
 *   titulo: PostgreSQL Functions
 *   subtitulo: Guía Profesional de Diseño y Performance
 *   autor: Junior C. Rodríguez V.
 *   idioma: es
 *   plantilla: tecnico            # tecnico | ninguna
 *   formato: 7x10                 # 7x10 | 6x9 | a5
 *   fuentes: tools/fonts          # carpeta con .woff/.woff2/.ttf/.otf (opcional)
 *   diagramas: diagrams/diagramas.json
 *   portada: { imagen: tools/portada.svg, antetitulo: …, edicion: … }
 *   contenido:
 *     - portada
 *     - legal: extras/legal.md
 *     - indice
 *     - archivo: capitulos/00-*.md
 *     - parte: Parte I
 *       titulo: Criterio y diseño
 *       subtitulo: Antes de escribir funciones…
 *     - titulo: Anexo A — Solucionario de retos
 *       intro: Aquí están mis soluciones…
 *       archivos: anexos/A-solucionario/reto-*.md
 *       cadaH2EnPagina: true
 *     - archivo: anexos/E-glosario.md
 *       h2EnIndice: false
 */

import type { SectionType } from '../domain/section';

export const PROJECT_MANIFEST_NAMES = ['libro.yaml', 'libro.yml', 'book.yaml', 'book.yml'] as const;

export interface ProjectCover {
  imagen: string | null;
  antetitulo: string;
  edicion: string;
}

export type ProjectEntry =
  | { kind: 'cover' }
  | { kind: 'toc' }
  | { kind: 'legal'; files: string[] }
  | { kind: 'part'; label: string; title: string; subtitle: string }
  | {
    kind: 'files';
    /** Rutas o patrones (`*`, `?`) relativos a la carpeta del proyecto. */
    files: string[];
    /** Título 1 que se antepone (une varios archivos en una sección). */
    title: string;
    intro: string;
    sectionType: SectionType | null;
    label: string;
    h2StartsPage: boolean;
    tocHeadings: boolean;
  };

export interface ProjectManifest {
  title: string;
  subtitle: string;
  motto: string;
  author: string;
  language: string;
  keywords: string[];
  template: 'technical' | 'none';
  format: string;
  fontsDir: string | null;
  diagramsFile: string | null;
  cover: ProjectCover;
  entries: ProjectEntry[];
}

export interface ManifestNormalization {
  manifest: ProjectManifest;
  errors: string[];
  warnings: string[];
}

const SECTION_TYPE_ALIASES: Record<string, SectionType> = {
  capitulo: 'CHAPTER', chapter: 'CHAPTER',
  anexo: 'APPENDIX', apendice: 'APPENDIX', appendix: 'APPENDIX',
  prologo: 'PROLOGUE', prologue: 'PROLOGUE',
  prefacio: 'PREFACE', preface: 'PREFACE', introduccion: 'PREFACE', introduction: 'PREFACE',
  epilogo: 'EPILOGUE', epilogue: 'EPILOGUE',
  autor: 'AUTHOR_NOTE', author: 'AUTHOR_NOTE', 'nota-del-autor': 'AUTHOR_NOTE',
  bibliografia: 'BIBLIOGRAPHY', bibliography: 'BIBLIOGRAPHY',
  dedicatoria: 'DEDICATION', dedication: 'DEDICATION',
  colofon: 'COLOPHON', colophon: 'COLOPHON',
  especial: 'SPECIAL', special: 'SPECIAL',
};

const FORMATS = new Set(['7x10', '6x9', 'a5']);

function obj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** Primera clave presente (alias en español e inglés). */
function pick(o: Record<string, unknown>, ...keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '';
}

function bool(v: unknown, fallback: boolean): boolean {
  return typeof v === 'boolean' ? v : fallback;
}

function strList(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(str).filter(Boolean);
  const s = str(v);
  return s ? [s] : [];
}

function plainKey(s: string): string {
  return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, '-');
}

/** Normaliza el YAML parseado. Nunca lanza: los problemas van a `errors` / `warnings`. */
export function normalizeProjectManifest(raw: unknown): ManifestNormalization {
  const errors: string[] = [];
  const warnings: string[] = [];
  const root = obj(raw) ?? {};
  if (!obj(raw)) errors.push('El manifiesto no es un objeto YAML (clave: valor).');

  const title = str(pick(root, 'titulo', 'título', 'title'));
  if (!title) errors.push('Falta «titulo».');

  const tpl = plainKey(str(pick(root, 'plantilla', 'template')) || 'tecnico');
  const template: ProjectManifest['template'] = tpl === 'ninguna' || tpl === 'none' ? 'none' : 'technical';
  if (!['tecnico', 'technical', 'ninguna', 'none', 'libro-tecnico'].includes(tpl)) {
    warnings.push(`Plantilla «${tpl}» desconocida: se usa «Libro técnico».`);
  }

  let format = plainKey(str(pick(root, 'formato', 'format')) || '7x10').replace('×', 'x');
  if (!FORMATS.has(format)) {
    warnings.push(`Formato «${format}» desconocido: se usa 7x10 (opciones: 7x10, 6x9, a5).`);
    format = '7x10';
  }

  const coverRaw = obj(pick(root, 'portada', 'cover')) ?? {};
  const cover: ProjectCover = {
    imagen: str(pick(coverRaw, 'imagen', 'image')) || null,
    antetitulo: str(pick(coverRaw, 'antetitulo', 'antetítulo', 'kicker')),
    edicion: str(pick(coverRaw, 'edicion', 'edición', 'edition')),
  };

  const entries: ProjectEntry[] = [];
  const list = pick(root, 'contenido', 'content', 'orden');
  if (!Array.isArray(list) || list.length === 0) {
    errors.push('Falta «contenido»: la lista de archivos y Partes en orden.');
  } else {
    list.forEach((item, i) => {
      const where = `contenido[${i + 1}]`;
      if (typeof item === 'string') {
        const k = plainKey(item);
        if (k === 'portada' || k === 'cover') entries.push({ kind: 'cover' });
        else if (k === 'indice' || k === 'toc') entries.push({ kind: 'toc' });
        else entries.push({ kind: 'files', files: [item.trim()], title: '', intro: '', sectionType: null, label: '', h2StartsPage: false, tocHeadings: true });
        return;
      }
      const o = obj(item);
      if (!o) { warnings.push(`${where}: entrada no reconocida, se omite.`); return; }

      const legal = pick(o, 'legal');
      if (legal !== undefined) { entries.push({ kind: 'legal', files: strList(legal) }); return; }

      const part = pick(o, 'parte', 'part');
      if (part !== undefined) {
        const label = str(part);
        const partTitle = str(pick(o, 'titulo', 'título', 'title'));
        if (!partTitle) warnings.push(`${where}: la Parte «${label}» no tiene «titulo».`);
        entries.push({
          kind: 'part',
          label: /^([ivxlcdm]+|\d+)$/i.test(label) ? `Parte ${label}` : label,
          title: partTitle || label,
          subtitle: str(pick(o, 'subtitulo', 'subtítulo', 'subtitle')),
        });
        return;
      }

      const files = [...strList(pick(o, 'archivo', 'file')), ...strList(pick(o, 'archivos', 'files'))];
      const entryTitle = str(pick(o, 'titulo', 'título', 'title'));
      if (files.length === 0 && !entryTitle) { warnings.push(`${where}: sin «archivo» ni «titulo», se omite.`); return; }
      const tipo = plainKey(str(pick(o, 'tipo', 'type')));
      const sectionType = tipo ? SECTION_TYPE_ALIASES[tipo] ?? null : null;
      if (tipo && !sectionType) warnings.push(`${where}: tipo «${tipo}» desconocido; se deduce del título.`);
      entries.push({
        kind: 'files',
        files,
        title: entryTitle,
        intro: str(pick(o, 'intro', 'introduccion', 'introducción')),
        sectionType,
        label: str(pick(o, 'etiqueta', 'label')),
        h2StartsPage: bool(pick(o, 'cadaH2EnPagina', 'h2EnPaginaNueva', 'h2StartsPage'), false),
        tocHeadings: bool(pick(o, 'h2EnIndice', 'tocHeadings'), true),
      });
    });
  }

  return {
    manifest: {
      title,
      subtitle: str(pick(root, 'subtitulo', 'subtítulo', 'subtitle')),
      motto: str(pick(root, 'lema', 'motto', 'tagline')),
      author: str(pick(root, 'autor', 'author')),
      language: str(pick(root, 'idioma', 'language', 'lang')) || 'es',
      keywords: strList(pick(root, 'palabrasClave', 'palabras_clave', 'keywords')),
      template,
      format,
      fontsDir: str(pick(root, 'fuentes', 'fonts')) || null,
      diagramsFile: str(pick(root, 'diagramas', 'diagrams')) || null,
      cover,
      entries,
    },
    errors,
    warnings,
  };
}

/** ¿Coincide un nombre de archivo con un patrón con `*` y `?` (sin `/`)? */
export function matchesFilePattern(name: string, pattern: string): boolean {
  const re = new RegExp('^' + pattern.split('').map(c =>
    c === '*' ? '[^/]*' : c === '?' ? '[^/]' : c.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('') + '$');
  return re.test(name);
}

/** Ruta relativa segura: sin `..`, sin absoluta, con `/`. null si sale de la carpeta. */
export function safeRelativePath(p: string): string | null {
  const norm = p.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+/g, '/');
  if (!norm || norm.startsWith('/') || /^[a-zA-Z]:/.test(norm)) return null;
  if (norm.split('/').some(seg => seg === '..')) return null;
  return norm;
}

/** Diagrama de diagramas.json: el comentario `<!-- DIAGRAMA: … -->` que contiene `match`. */
export interface ProjectDiagram {
  match: string;
  file: string;
  caption: string;
}

export function parseDiagramsJson(raw: unknown): { diagrams: ProjectDiagram[]; warnings: string[] } {
  const warnings: string[] = [];
  const diagrams: ProjectDiagram[] = [];
  const list = Array.isArray(raw) ? raw : obj(raw)?.diagramas ?? obj(raw)?.diagrams;
  if (!Array.isArray(list)) return { diagrams, warnings: ['diagramas.json no es una lista.'] };
  list.forEach((d, i) => {
    const o = obj(d);
    const match = o ? str(o.match) : '';
    const file = o ? str(o.svg ?? o.imagen ?? o.image ?? o.file) : '';
    if (!match || !file) { warnings.push(`diagramas.json[${i + 1}]: faltan «match» o «svg».`); return; }
    diagrams.push({ match, file, caption: o ? str(o.caption ?? o.pie) : '' });
  });
  return { diagrams, warnings };
}

/** Lo que el main entrega al renderer tras leer la carpeta. */
export interface ProjectBundle {
  rootDir: string;
  manifestFile: string;
  manifest: ProjectManifest;
  /** Archivos resueltos por entrada (mismo índice que manifest.entries), rutas relativas. */
  entryFiles: string[][];
  /** Texto de cada Markdown por ruta relativa. */
  texts: Record<string, string>;
  diagrams: (ProjectDiagram & { path: string | null })[];
  /** Rutas absolutas de las fuentes del proyecto. */
  fontPaths: string[];
  /** Ruta absoluta de la imagen de portada. */
  coverPath: string | null;
  errors: string[];
  warnings: string[];
}
