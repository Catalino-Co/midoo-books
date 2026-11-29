/**
 * book-templates.service.ts — aplica una plantilla (book-templates.ts) a un libro
 * con los servicios de siempre (maqueta, secciones, bloques).
 */

import { updateLayoutSettings } from './layout.service';
import { createBlocks, createSection, listSections } from './content.service';
import {
  getBookTemplate,
  type BookTemplateId,
  type BookTemplateLayoutOptions,
  type TemplateContext,
} from '$lib/core/editorial/book-templates';

/**
 * Añade al libro las fuentes que trae la plantilla (content/fonts). Solo en la app de
 * escritorio; las que el libro ya tiene (misma familia, peso y estilo) no se duplican.
 */
export async function importTemplateFonts(bookId: string, templateId: BookTemplateId): Promise<number> {
  const files = getBookTemplate(templateId).fonts ?? [];
  const api = typeof window !== 'undefined' ? window.electronAPI?.templates : undefined;
  if (!files.length || !api?.importFonts) return 0;
  const r = await api.importFonts(bookId, files);
  if (r && 'error' in r) throw new Error(r.error);
  return r.imported.length;
}

/** Solo el diseño: tamaño, márgenes, tipografía, estilos, pie, fondo y fuentes. No toca el contenido. */
export async function applyTemplateDesign(
  bookId: string,
  templateId: BookTemplateId,
  opts: BookTemplateLayoutOptions = {},
): Promise<void> {
  const t = getBookTemplate(templateId);
  const patch = t.layout(opts);
  if (Object.keys(patch).length === 0) return;
  await updateLayoutSettings(bookId, patch);
  await importTemplateFonts(bookId, templateId);
}

/** Diseño + secciones y bloques de ejemplo (para libros nuevos). */
export async function applyBookTemplate(
  bookId: string,
  templateId: BookTemplateId,
  ctx: Omit<TemplateContext, 'year'> & { year?: number },
  opts: BookTemplateLayoutOptions = {},
): Promise<void> {
  const t = getBookTemplate(templateId);
  await applyTemplateDesign(bookId, templateId, opts);
  const existing = await listSections(bookId);
  let order = existing.length;
  for (const s of t.scaffold({ ...ctx, year: ctx.year ?? new Date().getFullYear() })) {
    const section = await createSection({
      bookId,
      sectionType: s.sectionType,
      title: s.title,
      orderIndex: order++,
      includeInToc: s.includeInToc,
      startOnRightPage: s.startOnRightPage,
      settingsJson: s.settingsJson ?? null,
    });
    await createBlocks(s.blocks.map((b, bi) => ({
      sectionId: section.id,
      blockType: b.blockType,
      contentText: b.contentText ?? '',
      contentJson: b.contentJson ?? null,
      metadataJson: b.metadataJson ?? null,
      styleVariant: b.styleVariant ?? 'default',
      orderIndex: bi,
    })));
  }
}
