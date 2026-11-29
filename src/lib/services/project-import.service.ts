/**
 * project-import.service.ts — «Importar proyecto»: una carpeta con libro.yaml se
 * convierte en un libro nuevo con plantilla, fuentes, diagramas, portada, Partes,
 * capítulos y anexos.
 *
 * Solo en la app de escritorio (el main lee la carpeta: project-reader.ts).
 */

import type { ProjectBundle } from '$lib/core/editorial/project-manifest';
import { buildProjectSections, type ProjectBuildResult } from '$lib/core/editorial/project-import';
import { DEFAULT_CALLOUTS } from '$lib/core/editorial/components-config';
import { TECHNICAL_BADGE_JSON } from '$lib/core/editorial/book-templates';
import { getSectionCreationDefaults } from '$lib/core/editorial/section-type-catalog';
import { createBook, updateBook } from './books.service';
import { applyTemplateDesign } from './book-templates.service';
import { importAssetFiles } from './assets.service';
import { createBlocks, createSection } from './content.service';

function api() {
  return typeof window !== 'undefined' ? window.electronAPI?.projects : undefined;
}

export function projectsAvailable(): boolean {
  return typeof api()?.pick === 'function';
}

/** Diálogo de carpeta. null si se cancela. */
export async function pickProject(): Promise<ProjectBundle | null> {
  const a = api();
  if (!a) throw new Error('Importar proyecto solo está en la app de escritorio.');
  const r = await a.pick();
  if ('error' in r) throw new Error(r.error);
  if ('canceled' in r) return null;
  return r;
}

/** Relee la carpeta elegida (después de corregir libro.yaml). */
export async function reloadProject(): Promise<ProjectBundle> {
  const a = api();
  if (!a) throw new Error('Importar proyecto solo está en la app de escritorio.');
  const r = await a.reload();
  if ('error' in r) throw new Error(r.error);
  return r;
}

export interface ProjectImportOptions {
  /** Familia de formato de la plantilla (7x10, 6x9, a5); por defecto la del manifiesto. */
  format?: string;
}

export interface ProjectImportResult {
  bookId: string;
  warnings: string[];
  stats: ProjectBuildResult['stats'];
  ms: number;
}

export type ProjectImportProgress = (step: string, done: number, total: number) => void;

/** Vista previa sin tocar la base de datos (para el modal). */
export function previewProject(bundle: ProjectBundle): ProjectBuildResult {
  const fakeDiagrams = Object.fromEntries(bundle.diagrams.filter(d => d.path).map(d => [d.file, 'preview']));
  return buildProjectSections(bundle, { diagrams: fakeDiagrams, coverAssetId: bundle.coverPath ? 'preview' : null }, {
    stripFigureNumbers: bundle.manifest.template === 'technical',
    knownCalloutKinds: Object.keys(DEFAULT_CALLOUTS),
  });
}

export async function importProject(
  input: ProjectBundle,
  opts: ProjectImportOptions = {},
  onProgress: ProjectImportProgress = () => {},
): Promise<ProjectImportResult> {
  // Copia plana: el diálogo guarda el proyecto en un $state (Proxy), que no pasa por IPC.
  const bundle = JSON.parse(JSON.stringify(input)) as ProjectBundle;
  if (bundle.errors.length) throw new Error(bundle.errors.join('\n'));
  const t0 = Date.now();
  const m = bundle.manifest;
  const technical = m.template === 'technical';

  onProgress('Creando el libro', 0, 4);
  const book = await createBook({
    title: m.title,
    subtitle: m.subtitle || undefined,
    authorName: m.author || undefined,
    description: m.motto || undefined,
    languageCode: m.language || 'es',
    status: 'draft',
  });

  onProgress('Aplicando la plantilla y las fuentes', 1, 4);
  if (technical) await applyTemplateDesign(book.id, 'technical', { format: opts.format ?? m.format });
  if (bundle.fontPaths.length) await importAssetFiles(book.id, bundle.fontPaths);

  onProgress('Importando diagramas y portada', 2, 4);
  const diagrams: Record<string, string> = {};
  const withPath = bundle.diagrams.filter(d => d.path);
  if (withPath.length) {
    const assets = await importAssetFiles(book.id, withPath.map(d => d.path!));
    withPath.forEach((d, i) => { if (assets[i]) diagrams[d.file] = assets[i]!.id; });
  }
  let coverAssetId: string | null = null;
  if (bundle.coverPath) coverAssetId = (await importAssetFiles(book.id, [bundle.coverPath]))[0]?.id ?? null;
  // Portada del libro: miniatura en la biblioteca y cover-image del EPUB.
  if (coverAssetId) await updateBook(book.id, { coverAssetId });

  const built = buildProjectSections(bundle, { diagrams, coverAssetId }, {
    stripFigureNumbers: technical,
    knownCalloutKinds: Object.keys(DEFAULT_CALLOUTS),
    badgeContentJson: technical ? TECHNICAL_BADGE_JSON : undefined,
  });

  onProgress('Creando secciones y bloques', 3, 4);
  let order = 0;
  for (const s of built.sections) {
    const defaults = getSectionCreationDefaults(s.sectionType);
    const section = await createSection({
      bookId: book.id,
      sectionType: s.sectionType,
      title: s.title,
      orderIndex: order++,
      includeInToc: defaults.includeInToc,
      // Como en el libro de referencia: cada sección empieza en página nueva, no
      // necesariamente a la derecha (sin páginas en blanco intercaladas).
      startOnRightPage: false,
      settingsJson: s.settingsJson,
    });
    if (s.blocks.length) {
      await createBlocks(s.blocks.map((b, i) => ({
        sectionId: section.id,
        blockType: b.blockType,
        contentText: b.contentText,
        contentJson: b.contentJson ?? null,
        metadataJson: b.metadataJson ?? null,
        styleVariant: b.styleVariant ?? 'default',
        orderIndex: i,
      })));
    }
  }
  onProgress('Listo', 4, 4);
  return { bookId: book.id, warnings: [...bundle.warnings, ...built.warnings], stats: built.stats, ms: Date.now() - t0 };
}
