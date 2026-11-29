/**
 * IPC — portada del libro como imagen.
 *
 *   covers:renderJpeg(bookId, heightPx)  la sección Portada tal como se ve (imagen + texto)
 *                                        en JPEG: portada para la tienda y cover-image del EPUB.
 *   covers:thumbnail(bookId)             miniatura en caché para la Biblioteca (se regenera
 *                                        si la portada cambió). null si el libro no tiene portada.
 *
 * Se renderiza /export-render?only=cover en una ventana fuera de pantalla (offscreen):
 * el mismo BookPage que el PDF, así que la imagen es la portada del PDF.
 */

import { BrowserWindow, ipcMain, nativeImage } from 'electron';
import { existsSync, statSync, writeFileSync } from 'fs';
import { join } from 'path';
import { uiUrl } from '../../main/ui-origin';
import { getDatabase } from '../../database/connection';
import * as LayoutRepo from '../../database/repositories/LayoutRepository';
import * as AssetRepo from '../../database/repositories/AssetRepository';
import * as BookRepo from '../../database/repositories/BookRepository';
import { getBookMediaDir } from '../../lib/book-media-paths';
import { pageDimensionsMm } from '../../../src/lib/core/editorial/document-page-geometry';
import { renderPrintCoverPdf } from './exports.handlers';

const PX_PER_MM = 96 / 25.4;
/**
 * Lado de cada tesela de captura. La ventana no puede ser mayor que la pantalla (Linux
 * la recorta aunque sea offscreen; un portátil pequeño también), así que la portada se
 * captura por teselas y se cose: el resultado no depende de la pantalla.
 */
const TILE = 600;
const THUMB_HEIGHT = 480;
const THUMB_FILE = 'cover-thumb.jpg';

export interface CoverRender {
  jpeg: Buffer;
  widthPx: number;
  heightPx: number;
}

/** Sección Portada → JPEG del alto pedido (ancho según el formato). null si no hay portada. */
export async function renderCoverJpeg(bookId: string, heightPx = 2560, quality = 90): Promise<CoverRender | null> {
  const layout = LayoutRepo.getLayoutSettingsByBookId(bookId);
  if (!layout) return null;
  const { widthMm, heightMm } = pageDimensionsMm(layout);
  const h = Math.max(100, Math.min(8000, Math.round(heightPx)));
  const w = Math.round(widthMm * PX_PER_MM * (h / (heightMm * PX_PER_MM)));

  const win = new BrowserWindow({
    show: false,
    width: TILE,
    height: TILE,
    useContentSize: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // Fuera de pantalla: admite tamaños mayores que la pantalla y no necesita mostrarse.
      offscreen: true,
    },
  });
  try {
    await win.loadURL(uiUrl(`/export-render/${encodeURIComponent(bookId)}?only=cover&px=${h}`));
    const ready = await win.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const timer = setTimeout(() => resolve({ ok: false, error: 'timeout' }), 60000);
        const done = (v) => { clearTimeout(timer); resolve(v); };
        const fail = (e) => { clearTimeout(timer); resolve({ ok: false, error: String(e && e.message || e) }); };
        // La ruta crea __exportReady al montarse (después de 'load'): se espera a que exista.
        const wait = () => window.__exportReady ? window.__exportReady.then(done, fail) : setTimeout(wait, 30);
        document.addEventListener('export-ready', (ev) => done(ev.detail), { once: true });
        wait();
      })
    `) as { ok: boolean; error?: string; pages?: number; widthPx?: number; heightPx?: number };
    if (!ready?.ok) throw new Error(`No se pudo renderizar la portada: ${ready?.error ?? 'error'}`);
    if (!ready.pages) return null;
    const W = ready.widthPx ?? w;
    const H = ready.heightPx ?? h;
    const out = Buffer.alloc(W * H * 4);
    for (let ty = 0; ty < H; ty += TILE) {
      for (let tx = 0; tx < W; tx += TILE) {
        const tw = Math.min(TILE, W - tx);
        const th = Math.min(TILE, H - ty);
        // Desplaza la portada bajo la ventana y espera a que se pinte.
        await win.webContents.executeJavaScript(`
          new Promise(r => { const el = document.querySelector('.cover-shot');
            if (el) el.style.transform = 'translate(${-tx}px, ${-ty}px)';
            requestAnimationFrame(() => requestAnimationFrame(r)); })`);
        await new Promise(r => setTimeout(r, 40));
        let img = await win.webContents.capturePage({ x: 0, y: 0, width: tw, height: th });
        // Pantallas de alta densidad: la captura llega al doble; se lleva al tamaño pedido.
        if (img.getSize().width !== tw || img.getSize().height !== th) img = img.resize({ width: tw, height: th, quality: 'best' });
        const bmp = img.toBitmap();
        for (let row = 0; row < th; row++) {
          bmp.copy(out, ((ty + row) * W + tx) * 4, row * tw * 4, (row + 1) * tw * 4);
        }
      }
    }
    const full = nativeImage.createFromBitmap(out, { width: W, height: H });
    return { jpeg: full.toJPEG(quality), widthPx: W, heightPx: H };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/** Última modificación de lo que se ve en la portada (libro, maqueta, sección y bloques). */
function coverUpdatedAt(bookId: string): number {
  const db = getDatabase();
  const q = (sql: string, params: unknown[]) => {
    const r = db.exec(sql, params as never);
    const v = r[0]?.values[0]?.[0];
    return v ? Date.parse(String(v).replace(' ', 'T') + (String(v).includes('Z') || String(v).includes('+') ? '' : 'Z')) || 0 : 0;
  };
  return Math.max(
    q('SELECT updated_at FROM book_projects WHERE id = ?', [bookId]),
    q('SELECT updated_at FROM layout_settings WHERE book_id = ?', [bookId]),
    q("SELECT MAX(updated_at) FROM document_sections WHERE book_id = ? AND section_type = 'COVER'", [bookId]),
    q("SELECT MAX(b.updated_at) FROM document_blocks b JOIN document_sections s ON s.id = b.section_id WHERE s.book_id = ? AND s.section_type = 'COVER'", [bookId]),
  );
}

function hasCoverSection(bookId: string): boolean {
  const r = getDatabase().exec("SELECT COUNT(*) FROM document_sections WHERE book_id = ? AND section_type = 'COVER'", [bookId]);
  return Number(r[0]?.values[0]?.[0] ?? 0) > 0;
}

// Una miniatura a la vez: la Biblioteca puede pedir muchas.
let queue: Promise<unknown> = Promise.resolve();

/** Miniatura para la Biblioteca: storagePath relativo al libro + versión para no usar la caché vieja. */
export async function coverThumbnail(bookId: string): Promise<{ storagePath: string; version: number } | null> {
  const job = queue.then(async () => {
    if (!BookRepo.getBookById(bookId)) return null;
    const file = join(getBookMediaDir(bookId), THUMB_FILE);
    if (!hasCoverSection(bookId)) {
      // Sin sección Portada: la imagen de portada del libro, si la tiene.
      const book = BookRepo.getBookById(bookId);
      const asset = book?.coverAssetId ? AssetRepo.getAssetById(book.coverAssetId) : null;
      return asset ? { storagePath: asset.storagePath, version: 0 } : null;
    }
    const fresh = existsSync(file) && statSync(file).mtimeMs >= coverUpdatedAt(bookId);
    if (!fresh) {
      const r = await renderCoverJpeg(bookId, THUMB_HEIGHT, 82);
      if (!r) return null;
      writeFileSync(file, r.jpeg);
    }
    return { storagePath: `media/${THUMB_FILE}`, version: Math.round(statSync(file).mtimeMs) };
  });
  queue = job.catch(() => undefined);
  return job;
}

export function registerCoverHandlers(): void {
  ipcMain.handle('covers:renderJpeg', async (_e, bookId: string, heightPx?: number) => {
    try {
      const r = await renderCoverJpeg(bookId, heightPx ?? 2560);
      return r ? { jpeg: r.jpeg, widthPx: r.widthPx, heightPx: r.heightPx } : null;
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  ipcMain.handle('covers:thumbnail', async (_e, bookId: string) => {
    try {
      return await coverThumbnail(bookId);
    } catch (err) {
      console.warn('[covers:thumbnail]', bookId, err);
      return null;
    }
  });
  ipcMain.handle('covers:renderPrintPdf', async (_e, bookId: string, opts: { paper?: string } = {}) => {
    try {
      return await renderPrintCoverPdf(bookId, opts.paper ?? 'white');
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });
  console.log('[IPC] Handlers de portada registrados.');
}
