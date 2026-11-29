/**
 * covers.service.ts — portada como imagen (tienda, EPUB, Biblioteca) y cubierta de
 * impresión para KDP. Solo en la app de escritorio (el main renderiza en una ventana
 * oculta: covers.handlers.ts).
 */

import { assetDisplayUrl } from './assets.service';

function api() {
  return typeof window !== 'undefined' ? window.electronAPI?.covers : undefined;
}

export function coversAvailable(): boolean {
  return typeof api()?.renderJpeg === 'function';
}

/** La sección Portada en JPEG (alto en px). null si el libro no tiene Portada. */
export async function renderCoverJpeg(bookId: string, heightPx = 2560): Promise<{ jpeg: Uint8Array; widthPx: number; heightPx: number } | null> {
  const a = api();
  if (!a) return null;
  const r = await a.renderJpeg(bookId, heightPx);
  if (r && 'error' in r) throw new Error(r.error);
  return r;
}

/** URL de la miniatura de portada para la Biblioteca (o null). */
export async function coverThumbnailUrl(bookId: string): Promise<string | null> {
  const a = api();
  if (!a?.thumbnail) return null;
  const t = await a.thumbnail(bookId).catch(() => null);
  return t ? `${assetDisplayUrl(bookId, t.storagePath)}?v=${t.version}` : null;
}

/** Nombre de archivo seguro a partir del título. */
export function coverFileName(title: string, suffix: string, ext: string): string {
  const base = title.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'libro';
  return `${base}-${suffix}.${ext}`;
}

/** Portada para la tienda: JPG de 2560 px de alto (KDP recomienda 1600 × 2560). */
export async function exportStoreCover(bookId: string, title: string): Promise<{ success: boolean; path?: string; canceled?: boolean; widthPx?: number; heightPx?: number }> {
  const r = await renderCoverJpeg(bookId, 2560);
  if (!r) throw new Error('El libro no tiene una sección Portada. Añádela en Contenido (tipo «Portada»).');
  const save = await saveFile(
    r.jpeg as unknown as Buffer,
    coverFileName(title, 'portada', 'jpg'),
    [{ name: 'Imagen JPEG', extensions: ['jpg'] }],
  );
  if ('error' in save) throw new Error(save.error);
  return { ...save, widthPx: r.widthPx, heightPx: r.heightPx };
}

export type { PrintPaper } from '$lib/core/editorial/print-cover';
import type { PrintPaper } from '$lib/core/editorial/print-cover';

function saveFile(...args: Parameters<NonNullable<typeof window.electronAPI>['exports']['saveFile']>) {
  const ex = window.electronAPI?.exports;
  if (!ex) throw new Error('Guardar archivos solo está en la app de escritorio.');
  return ex.saveFile(...args);
}

/** Cubierta de impresión para KDP en PDF (contraportada + lomo + portada con sangrado). */
export async function exportPrintCover(bookId: string, title: string, paper: PrintPaper): Promise<{ success: boolean; path?: string; canceled?: boolean; info?: PrintCoverInfo }> {
  const a = api();
  if (!a?.renderPrintPdf) throw new Error('La cubierta de impresión solo está en la app de escritorio.');
  const r = await a.renderPrintPdf(bookId, { paper });
  if ('error' in r) throw new Error(r.error);
  const save = await saveFile(
    r.pdf as unknown as Buffer,
    coverFileName(title, 'cubierta-kdp', 'pdf'),
    [{ name: 'PDF', extensions: ['pdf'] }],
  );
  if ('error' in save) throw new Error(save.error);
  return { ...save, info: r.info };
}
