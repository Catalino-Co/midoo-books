/**
 * electron/lib/project-reader.ts — lee una carpeta de proyecto de libro (libro.yaml +
 * Markdown + diagramas + fuentes + portada) y la entrega al renderer como ProjectBundle.
 *
 * Solo se lee dentro de la carpeta elegida: las rutas del manifiesto con `..` o
 * absolutas se rechazan. Los patrones admiten `*` y `?` en el nombre del archivo.
 */

import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { basename, dirname, join } from 'path';
import yaml from 'js-yaml';
import {
  PROJECT_MANIFEST_NAMES,
  matchesFilePattern,
  normalizeProjectManifest,
  parseDiagramsJson,
  safeRelativePath,
  type ProjectBundle,
} from '../../src/lib/core/editorial/project-manifest';

const FONT_EXT = /\.(woff2?|ttf|otf)$/i;
const MAX_MARKDOWN_BYTES = 20 * 1024 * 1024;

function isDir(p: string): boolean {
  try { return statSync(p).isDirectory(); } catch { return false; }
}
function isFile(p: string): boolean {
  try { return statSync(p).isFile(); } catch { return false; }
}

/** Carpeta → su libro.yaml; archivo .yaml → él mismo. null si no hay manifiesto. */
export function findProjectManifest(path: string): string | null {
  if (isFile(path) && /\.ya?ml$/i.test(path)) return path;
  if (!isDir(path)) return null;
  for (const name of PROJECT_MANIFEST_NAMES) {
    const p = join(path, name);
    if (isFile(p)) return p;
  }
  return null;
}

/** Expande un patrón relativo (solo el último segmento puede llevar comodines). */
export function expandProjectPattern(rootDir: string, pattern: string): string[] {
  const rel = safeRelativePath(pattern);
  if (!rel) return [];
  if (!/[*?]/.test(rel)) return isFile(join(rootDir, rel)) ? [rel] : [];
  const dir = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '';
  const filePattern = rel.slice(rel.lastIndexOf('/') + 1);
  if (/[*?]/.test(dir)) return [];
  const abs = join(rootDir, dir);
  if (!isDir(abs)) return [];
  return readdirSync(abs)
    .filter(n => matchesFilePattern(n, filePattern) && isFile(join(abs, n)))
    .sort((a, b) => a.localeCompare(b, 'es', { numeric: true }))
    .map(n => (dir ? `${dir}/${n}` : n));
}

/**
 * Lee el proyecto. No lanza por problemas del contenido: van a `errors` / `warnings`
 * (el renderer los muestra antes de importar).
 */
export function readProject(path: string): ProjectBundle {
  const manifestFile = findProjectManifest(path);
  const rootDir = manifestFile ? dirname(manifestFile) : path;
  const empty: ProjectBundle = {
    rootDir, manifestFile: manifestFile ?? '', manifest: normalizeProjectManifest({}).manifest,
    entryFiles: [], texts: {}, diagrams: [], fontPaths: [], coverPath: null, errors: [], warnings: [],
  };
  if (!manifestFile) {
    return { ...empty, errors: [`No hay ${PROJECT_MANIFEST_NAMES[0]} en ${basename(path)}. Crea uno con el orden del libro (ver la ayuda de «Importar proyecto»).`] };
  }

  let raw: unknown;
  try {
    raw = yaml.safeLoad(readFileSync(manifestFile, 'utf8'));
  } catch (e) {
    const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return { ...empty, errors: [`${basename(manifestFile)} no es YAML válido: ${msg}`] };
  }
  const { manifest, errors, warnings } = normalizeProjectManifest(raw);

  // Markdown de cada entrada
  const texts: Record<string, string> = {};
  let bytes = 0;
  const entryFiles = manifest.entries.map(entry => {
    if (entry.kind !== 'files' && entry.kind !== 'legal') return [];
    const out: string[] = [];
    for (const pattern of entry.files) {
      if (!safeRelativePath(pattern)) { errors.push(`Ruta fuera de la carpeta del proyecto: ${pattern}`); continue; }
      const found = expandProjectPattern(rootDir, pattern);
      if (found.length === 0) warnings.push(`No existe: ${pattern}`);
      for (const f of found) {
        if (!(f in texts)) {
          const t = readFileSync(join(rootDir, f), 'utf8');
          bytes += t.length;
          texts[f] = t;
        }
        out.push(f);
      }
    }
    return out;
  });
  if (bytes > MAX_MARKDOWN_BYTES) errors.push('El proyecto tiene más de 20 MB de Markdown.');

  // Diagramas
  const diagrams: ProjectBundle['diagrams'] = [];
  if (manifest.diagramsFile) {
    const rel = safeRelativePath(manifest.diagramsFile);
    const abs = rel ? join(rootDir, rel) : '';
    if (!rel || !isFile(abs)) {
      warnings.push(`No existe el archivo de diagramas: ${manifest.diagramsFile}`);
    } else {
      try {
        const parsed = parseDiagramsJson(JSON.parse(readFileSync(abs, 'utf8')));
        warnings.push(...parsed.warnings);
        for (const d of parsed.diagrams) {
          const fileRel = safeRelativePath(d.file);
          const p = fileRel ? join(dirname(abs), fileRel) : '';
          if (!fileRel || !isFile(p)) warnings.push(`Falta la imagen del diagrama: ${d.file}`);
          diagrams.push({ ...d, path: fileRel && isFile(p) ? p : null });
        }
      } catch (e) {
        warnings.push(`diagramas.json no se pudo leer: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  // Fuentes: «-latin-ext-» después de «-latin-» (la cara completa se registra primero)
  const fontPaths: string[] = [];
  if (manifest.fontsDir) {
    const rel = safeRelativePath(manifest.fontsDir);
    const abs = rel ? join(rootDir, rel) : '';
    if (!rel || !isDir(abs)) warnings.push(`No existe la carpeta de fuentes: ${manifest.fontsDir}`);
    else {
      const names = readdirSync(abs).filter(n => FONT_EXT.test(n));
      names.sort((a, b) => Number(/-ext-/.test(a)) - Number(/-ext-/.test(b)) || a.localeCompare(b));
      fontPaths.push(...names.map(n => join(abs, n)));
    }
  }

  // Portada
  let coverPath: string | null = null;
  if (manifest.cover.imagen) {
    const rel = safeRelativePath(manifest.cover.imagen);
    const abs = rel ? join(rootDir, rel) : '';
    if (rel && existsSync(abs) && isFile(abs)) coverPath = abs;
    else warnings.push(`No existe la imagen de portada: ${manifest.cover.imagen}`);
  }

  return { rootDir, manifestFile, manifest, entryFiles, texts, diagrams, fontPaths, coverPath, errors, warnings };
}
