/**
 * IPC — metadatos e importación de assets (PARTE 8).
 */

import { ipcMain, dialog } from 'electron';
import * as AssetRepo from '../../database/repositories/AssetRepository';
import { extname } from 'path';
import { importAssetFromPath, importFontIfNew } from '../../services/asset-import';
import { isFontExtension } from '../../lib/font-metadata';
import { getBooksRootDir } from '../../lib/book-media-paths';
import { moveAssetFileToTrash, moveBookFolderToTrash } from '../../lib/media-trash';
import { trashDir } from '../../database/connection';
import type { UpdateAssetInput } from '../../../src/lib/core/domain/asset';

function safe<T>(fn: () => T): T | { error: string } {
  try {
    return fn();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[IPC assets]', msg);
    return { error: msg };
  }
}

export function registerAssetHandlers(): void {
  ipcMain.handle('assets:listByBook', (_e, bookId: string) =>
    safe(() => AssetRepo.listAssetsByBook(bookId)),
  );

  ipcMain.handle('assets:getById', (_e, id: string) =>
    safe(() => AssetRepo.getAssetById(id)),
  );

  ipcMain.handle('assets:update', (_e, id: string, input: UpdateAssetInput) =>
    safe(() => AssetRepo.updateAsset(id, input)),
  );

  ipcMain.handle('assets:delete', (_e, id: string) =>
    safe(() => {
      const a = AssetRepo.getAssetById(id);
      if (!a) return { deleted: false };
      AssetRepo.deleteAsset(id);
      // El archivo va a la papelera de medios (30 días): si el usuario restaura una
      // copia de la BD, la imagen se puede recuperar.
      try {
        moveAssetFileToTrash(getBooksRootDir(), trashDir(), a.bookId, a.storagePath);
      } catch (e) {
        console.warn('[IPC assets] No se pudo mover a la papelera', a.storagePath, e);
      }
      return { deleted: true };
    }),
  );

  ipcMain.handle('assets:pickAndImport', async (_e, bookId: string, kind: 'image' | 'font' = 'image') => {
    try {
      const isFont = kind === 'font';
      const r = await dialog.showOpenDialog({
        title:      isFont ? 'Añadir fuentes al libro' : 'Añadir imágenes al libro',
        buttonLabel: 'Importar',
        filters:    isFont
          ? [{ name: 'Fuentes (TTF, OTF, WOFF, WOFF2)', extensions: ['ttf', 'otf', 'woff', 'woff2'] }]
          : [
            { name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] },
            { name: 'Todos', extensions: ['*'] },
          ],
        properties: ['openFile', 'multiSelections'],
      });
      if (r.canceled || r.filePaths.length === 0) {
        return { imported: [] as ReturnType<typeof AssetRepo.listAssetsByBook> };
      }
      const imported = [];
      for (const p of r.filePaths) {
        try {
          imported.push(importAssetFromPath({ bookId, sourcePath: p, assetType: isFont ? 'font' : 'image' }));
        } catch (err) {
          console.warn('[assets:pickAndImport]', p, err);
        }
      }
      return { imported };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { error: msg };
    }
  });

  ipcMain.handle('assets:importPaths', (_e, bookId: string, paths: string[]) =>
    safe(() => {
      const imported = [];
      for (const p of paths) {
        // Fuentes: sin duplicar familia/peso/estilo (devuelve la que ya tenía el libro).
        imported.push(isFontExtension(extname(p)) ? importFontIfNew(bookId, p).asset : importAssetFromPath({ bookId, sourcePath: p, assetType: 'image' }));
      }
      return { imported };
    }),
  );

  console.log('[IPC] Handlers de assets registrados.');
}

/**
 * Tras borrar el libro en la BD, su carpeta de medios va a la papelera (30 días).
 */
export function removeBookMediaFolder(bookId: string): void {
  try {
    moveBookFolderToTrash(getBooksRootDir(), trashDir(), bookId);
  } catch (e) {
    console.warn('[IPC] removeBookMediaFolder', bookId, e);
  }
}
