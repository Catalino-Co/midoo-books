/**
 * electron/main/ui-origin.ts
 *
 * Única fuente de verdad sobre DÓNDE vive la UI (renderer):
 *   - Desarrollo (sin empaquetar): servidor de Vite en DEV_URL.
 *   - Producción (empaquetada) o MIDOO_LOAD_BUILD=1: build estático vía app://midoo/.
 *
 * El proceso main usa este módulo tanto para cargar la ventana principal como para
 * construir la URL de la ruta headless de exportación a PDF. Así el main nunca confía
 * en una URL enviada desde el renderer.
 */

import { app, net } from 'electron';
import { existsSync, statSync } from 'fs';
import { join } from 'path';
import { APP_ORIGIN, getBuildDir } from './app-protocol';

/** URL del servidor de desarrollo de Vite (ver vite.config.js). */
export const DEV_URL = 'http://localhost:5178';

let buildForced = false;

/** true si la UI se sirve desde el build estático (app://midoo/). */
export function loadsUiFromBuild(): boolean {
  return app.isPackaged || buildForced || process.env.MIDOO_LOAD_BUILD === '1';
}

/**
 * Desarrollo sin servidor de Vite: pasa a servir el build estático.
 * Llamar antes de registrar el protocolo app:// y de crear la ventana.
 */
export function forceBuildUi(): void {
  buildForced = true;
}

/** true si el servidor de Vite responde en DEV_URL. */
export async function devServerReachable(timeoutMs = 1500): Promise<boolean> {
  try {
    const res = await net.fetch(DEV_URL, { signal: AbortSignal.timeout(timeoutMs) });
    return res.status < 500;
  } catch {
    return false;
  }
}

/** Fecha del build estático de la UI, o null si no hay build. */
export function staticBuildDate(buildDir: string = getBuildDir()): Date | null {
  for (const f of ['200.html', 'index.html']) {
    const p = join(buildDir, f);
    try {
      if (existsSync(p)) return statSync(p).mtime;
    } catch { /* sigue */ }
  }
  return null;
}

/** Origen de la UI sin barra final: `http://localhost:5178` o `app://midoo`. */
export function getUiOrigin(): string {
  return loadsUiFromBuild() ? APP_ORIGIN : DEV_URL;
}

/** URL absoluta a una ruta de la UI. `path` debe empezar por `/`. */
export function uiUrl(path: string): string {
  return `${getUiOrigin()}${path}`;
}
