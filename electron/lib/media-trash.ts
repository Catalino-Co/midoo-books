/**
 * electron/lib/media-trash.ts
 *
 * Papelera de medios: al borrar un libro o una imagen, sus archivos no se eliminan
 * en el acto; se mueven a {userData}/trash y se purgan a los 30 días. Así, si el
 * usuario restaura una copia de seguridad de la BD, las imágenes de esos libros
 * se pueden recuperar (recoverMissingMedia).
 *
 * Estructura de la papelera:
 *   trash/<AAAAMMDD-HHMMSS>__book__<bookId>/media/foto.jpg     (libro entero)
 *   trash/<AAAAMMDD-HHMMSS>__asset__<bookId>/media/foto.jpg    (una imagen)
 *
 * Sin dependencias de Electron: las rutas raíz se pasan como parámetro (tests).
 */

import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'fs';
import { dirname, join } from 'path';

export const TRASH_RETENTION_DAYS = 30;

function pad(n: number): string { return String(n).padStart(2, '0'); }

function stamp(d: Date): string {
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseStamp(entry: string): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})__/.exec(entry);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

/** Normaliza storage_path (relativo al libro) y evita salir de la carpeta. */
function safeRelative(storagePath: string): string {
  return storagePath.replace(/^[/\\]+/, '').replace(/\.\./g, '');
}

/** Mueve (o copia y borra, si cruza de volumen) una ruta. */
function moveSync(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true });
  try {
    renameSync(src, dest);
  } catch {
    cpSync(src, dest, { recursive: true });
    rmSync(src, { recursive: true, force: true });
  }
}

function uniqueEntry(trashRoot: string, base: string): string {
  let name = base;
  for (let i = 2; existsSync(join(trashRoot, name)); i++) name = `${base}-${i}`;
  return name;
}

/** Mueve la carpeta de un libro (books/<id>) a la papelera. */
export function moveBookFolderToTrash(booksRoot: string, trashRoot: string, bookId: string, now = new Date()): string | null {
  const src = join(booksRoot, bookId);
  if (!existsSync(src)) return null;
  const entry = uniqueEntry(trashRoot, `${stamp(now)}__book__${bookId}`);
  moveSync(src, join(trashRoot, entry));
  return entry;
}

/** Mueve un archivo de un libro a la papelera, conservando su ruta relativa. */
export function moveAssetFileToTrash(
  booksRoot: string,
  trashRoot: string,
  bookId: string,
  storagePath: string,
  now = new Date(),
): string | null {
  const rel = safeRelative(storagePath);
  const src = join(booksRoot, bookId, rel);
  if (!existsSync(src)) return null;
  const entry = uniqueEntry(trashRoot, `${stamp(now)}__asset__${bookId}`);
  moveSync(src, join(trashRoot, entry, rel));
  return entry;
}

/** Borra de la papelera lo que tenga más de `days` días. */
export function purgeTrash(trashRoot: string, now = new Date(), days = TRASH_RETENTION_DAYS): string[] {
  if (!existsSync(trashRoot)) return [];
  const limit = now.getTime() - days * 86_400_000;
  const removed: string[] = [];
  for (const entry of readdirSync(trashRoot)) {
    const d = parseStamp(entry);
    if (d && d.getTime() < limit) {
      try { rmSync(join(trashRoot, entry), { recursive: true, force: true }); removed.push(entry); } catch { /* noop */ }
    }
  }
  return removed;
}

/**
 * Para cada asset de la BD cuyo archivo no exista, busca la versión más reciente en
 * la papelera (de ese libro) y la copia de vuelta. Devuelve cuántos recuperó.
 */
export function recoverMissingMedia(
  booksRoot: string,
  trashRoot: string,
  assets: { bookId: string; storagePath: string }[],
): number {
  if (!existsSync(trashRoot)) return 0;
  const entries = readdirSync(trashRoot).filter(e => parseStamp(e)).sort().reverse();
  let recovered = 0;
  for (const a of assets) {
    const rel = safeRelative(a.storagePath);
    const target = join(booksRoot, a.bookId, rel);
    if (existsSync(target)) continue;
    const entry = entries.find(e =>
      (e.includes(`__book__${a.bookId}`) || e.includes(`__asset__${a.bookId}`))
      && existsSync(join(trashRoot, e, rel)));
    if (!entry) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(trashRoot, entry, rel), target);
    recovered++;
  }
  return recovered;
}
