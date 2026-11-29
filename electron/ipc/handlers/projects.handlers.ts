/**
 * IPC — proyectos de libro (libro.yaml) y fuentes incluidas en las plantillas.
 *
 *   projects:pick            diálogo de carpeta → ProjectBundle (o { canceled: true })
 *   projects:reload          vuelve a leer la última carpeta elegida (tras corregir el YAML)
 *   templates:importFonts    añade al libro fuentes de content/fonts (sin duplicados)
 */

import { app, dialog, ipcMain } from 'electron';
import { existsSync } from 'fs';
import { basename, join } from 'path';
import { readProject } from '../../lib/project-reader';
import { importFontIfNew } from '../../services/asset-import';

let lastProjectPath: string | null = null;

/** Carpeta `content/` de la app: extraResources en la app empaquetada. */
export function contentDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'content') : join(app.getAppPath(), 'content');
}

function safe<T>(fn: () => T): T | { error: string } {
  try {
    return fn();
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}

export function registerProjectHandlers(): void {
  ipcMain.handle('projects:pick', async () => {
    try {
      const r = await dialog.showOpenDialog({
        title: 'Importar proyecto de libro',
        message: 'Elige la carpeta que contiene libro.yaml',
        buttonLabel: 'Importar',
        properties: ['openDirectory'],
      });
      if (r.canceled || r.filePaths.length === 0) return { canceled: true };
      lastProjectPath = r.filePaths[0]!;
      return readProject(lastProjectPath);
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.handle('projects:reload', () =>
    safe(() => {
      if (!lastProjectPath) throw new Error('No hay un proyecto elegido.');
      return readProject(lastProjectPath);
    }),
  );

  ipcMain.handle('templates:importFonts', (_e, bookId: string, files: string[]) =>
    safe(() => {
      const dir = join(contentDir(), 'fonts');
      const imported = [];
      let skipped = 0;
      for (const f of files) {
        const p = join(dir, basename(f)); // solo nombres: nunca fuera de content/fonts
        if (!existsSync(p)) { console.warn('[templates:importFonts] falta', p); continue; }
        const r = importFontIfNew(bookId, p);
        if (r.existed) skipped++;
        else imported.push(r.asset);
      }
      return { imported, skipped };
    }),
  );

  console.log('[IPC] Handlers de proyectos y plantillas registrados.');
}
