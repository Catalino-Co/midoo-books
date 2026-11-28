/**
 * electron/lib/font-metadata.ts
 *
 * Lee familia, peso y estilo de un archivo de fuente al importarlo.
 *   - TTF / OTF, WOFF (tablas con zlib) y WOFF2 (flujo brotli): tablas 'name'
 *     (IDs 16/17 o 1/2) y 'OS/2' (usWeightClass, fsSelection).
 *   - Si el archivo no se puede leer: se deduce del nombre del archivo
 *     («Quattrocento-Bold.ttf» → Quattrocento, 700, normal;
 *      «source-serif-4-latin-700-italic.woff» → Source Serif 4, 700, italic).
 * El usuario puede corregir la familia después en Estilos.
 */

import { inflateSync, brotliDecompressSync } from 'node:zlib';

export const FONT_EXTENSIONS = ['.ttf', '.otf', '.woff', '.woff2'] as const;

export interface FontMetadata {
  family: string;
  weight: number;
  style: 'normal' | 'italic';
}

export function isFontExtension(ext: string): boolean {
  return (FONT_EXTENSIONS as readonly string[]).includes(ext.toLowerCase());
}

export function fontMimeForExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.ttf':   return 'font/ttf';
    case '.otf':   return 'font/otf';
    case '.woff':  return 'font/woff';
    case '.woff2': return 'font/woff2';
    default:       return 'application/octet-stream';
  }
}

const WEIGHT_WORDS: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra[\s-]?light|ultra[\s-]?light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi[\s-]?bold|demi[\s-]?bold/i, 600],
  [/extra[\s-]?bold|ultra[\s-]?bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
];

/** Pesos que pueden aparecer al final del nombre heredado de la familia. */
const WEIGHT_SUFFIX = 'thin|hairline|extra ?light|ultra ?light|light|medium|semi ?bold|demi ?bold|extra ?bold|ultra ?bold|black|heavy';

function weightFromWords(s: string): number {
  for (const [re, w] of WEIGHT_WORDS) if (re.test(s)) return w;
  return 400;
}

/** Subconjuntos de Unicode que algunos paquetes ponen en el nombre del archivo. */
const SUBSET_WORDS = /^(latin|latin-ext|cyrillic|cyrillic-ext|greek|greek-ext|vietnamese|math|symbols|all)$/i;

/**
 * Convención de fontsource / Google Fonts descargadas:
 * «source-serif-4-latin-700-italic» → Source Serif 4, 700, italic.
 */
function fontMetadataFromFontsourceName(base: string): FontMetadata | null {
  const m = base.match(/^(.+?)-(?:(?:latin|latin-ext|cyrillic|cyrillic-ext|greek|greek-ext|vietnamese|math|symbols|all)-)*(\d{3})-(normal|italic)$/i);
  if (!m) return null;
  const words = m[1].split('-').filter(w => w && !SUBSET_WORDS.test(w));
  if (words.length === 0) return null;
  const family = words.map(w => w.length <= 3 && /^[a-z]+$/i.test(w) && w === w.toUpperCase() ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return { family, weight: Math.min(900, Math.max(100, Number(m[2]))), style: m[3].toLowerCase() === 'italic' ? 'italic' : 'normal' };
}

/** «EBGaramond-SemiBoldItalic» → { family: 'EB Garamond', weight: 600, style: 'italic' }. */
export function fontMetadataFromFilename(filename: string): FontMetadata {
  const base = filename.replace(/\.[^.]+$/, '');
  const fontsource = fontMetadataFromFontsourceName(base);
  if (fontsource) return fontsource;
  const [rawFamily, ...rest] = base.split(/[-_]/);
  const styleWords = rest.join(' ');
  const family = (rawFamily || base)
    // «EBGaramond» → «EB Garamond», «GlacialIndifference» → «Glacial Indifference»
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .trim();
  const numeric = styleWords.match(/\b([1-9]00)\b/);
  return {
    family: family || 'Fuente',
    weight: numeric ? Number(numeric[1]) : weightFromWords(styleWords),
    style:  /italic|oblique/i.test(styleWords) ? 'italic' : 'normal',
  };
}

function readTag(buf: Buffer, off: number): string {
  return buf.toString('latin1', off, off + 4);
}

function decodeNameString(buf: Buffer, platformId: number, start: number, length: number): string {
  if (start + length > buf.length) return '';
  if (platformId === 0 || platformId === 3) {
    // UTF-16BE
    let out = '';
    for (let i = 0; i + 1 < length; i += 2) out += String.fromCharCode(buf.readUInt16BE(start + i));
    return out;
  }
  return buf.toString('latin1', start, start + length);
}

type FontTables = Map<string, Buffer>;

/** Tablas de un TTF/OTF sin comprimir. */
function sfntTables(buf: Buffer): FontTables | null {
  if (buf.length < 12) return null;
  const version = buf.readUInt32BE(0);
  const tag = readTag(buf, 0);
  if (version !== 0x00010000 && tag !== 'OTTO' && tag !== 'true') return null;
  const numTables = buf.readUInt16BE(4);
  const tables: FontTables = new Map();
  for (let i = 0; i < numTables; i++) {
    const rec = 12 + i * 16;
    if (rec + 16 > buf.length) return null;
    const offset = buf.readUInt32BE(rec + 8);
    const length = buf.readUInt32BE(rec + 12);
    if (offset + length > buf.length) continue;
    tables.set(readTag(buf, rec), buf.subarray(offset, offset + length));
  }
  return tables;
}

/** WOFF 1.0: cada tabla va sola, comprimida con zlib si compLength < origLength. */
function woffTables(buf: Buffer): FontTables | null {
  if (buf.length < 44 || readTag(buf, 0) !== 'wOFF') return null;
  const numTables = buf.readUInt16BE(12);
  const tables: FontTables = new Map();
  for (let i = 0; i < numTables; i++) {
    const rec = 44 + i * 20;
    if (rec + 20 > buf.length) return null;
    const tag = readTag(buf, rec);
    if (tag !== 'name' && tag !== 'OS/2') continue;
    const offset = buf.readUInt32BE(rec + 4);
    const compLength = buf.readUInt32BE(rec + 8);
    const origLength = buf.readUInt32BE(rec + 12);
    if (offset + compLength > buf.length) return null;
    const raw = buf.subarray(offset, offset + compLength);
    tables.set(tag, compLength < origLength ? inflateSync(raw) : raw);
  }
  return tables;
}

/** Etiquetas conocidas de WOFF2 (índice = flags & 0x3f). */
const WOFF2_KNOWN_TAGS = [
  'cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep',
  'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE',
  'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt',
  'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar',
  'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill',
];

/** WOFF2: directorio con UIntBase128 y un único flujo brotli con las tablas seguidas. */
function woff2Tables(buf: Buffer): FontTables | null {
  if (buf.length < 48 || readTag(buf, 0) !== 'wOF2') return null;
  if (readTag(buf, 4) === 'ttcf') return null; // colecciones: no soportadas
  const numTables = buf.readUInt16BE(12);
  const totalCompressedSize = buf.readUInt32BE(20);
  let p = 48;
  const readBase128 = (): number => {
    let value = 0;
    for (let i = 0; i < 5; i++) {
      if (p >= buf.length) throw new Error('WOFF2 truncado');
      const byte = buf[p++];
      value = value * 128 + (byte & 0x7f);
      if ((byte & 0x80) === 0) return value;
    }
    throw new Error('UIntBase128 inválido');
  };
  const entries: { tag: string; length: number }[] = [];
  for (let i = 0; i < numTables; i++) {
    const flags = buf[p++];
    let tag: string;
    if ((flags & 0x3f) === 0x3f) { tag = readTag(buf, p); p += 4; } else tag = WOFF2_KNOWN_TAGS[flags & 0x3f] ?? '????';
    const transform = (flags >> 6) & 0x3;
    const origLength = readBase128();
    // glyf/loca: versión 0 = transformada; resto: versión ≠ 0 = transformada.
    const transformed = (tag === 'glyf' || tag === 'loca') ? transform === 0 : transform !== 0;
    const length = transformed ? readBase128() : origLength;
    entries.push({ tag, length });
  }
  if (p + totalCompressedSize > buf.length) return null;
  const stream = brotliDecompressSync(buf.subarray(p, p + totalCompressedSize));
  const tables: FontTables = new Map();
  let off = 0;
  for (const e of entries) {
    if (off + e.length > stream.length) break;
    if (e.tag === 'name' || e.tag === 'OS/2') tables.set(e.tag, stream.subarray(off, off + e.length));
    off += e.length;
  }
  return tables;
}

function metadataFromTables(tables: FontTables): FontMetadata | null {
  const name = tables.get('name');
  if (!name || name.length < 6) return null;
  const count = name.readUInt16BE(2);
  const stringOffset = name.readUInt16BE(4);
  const found: Record<number, { score: number; value: string }> = {};
  for (let i = 0; i < count; i++) {
    const r = 6 + i * 12;
    if (r + 12 > name.length) break;
    const platformId = name.readUInt16BE(r);
    const languageId = name.readUInt16BE(r + 4);
    const nameId = name.readUInt16BE(r + 6);
    if (![1, 2, 16, 17].includes(nameId)) continue;
    const length = name.readUInt16BE(r + 8);
    const offset = name.readUInt16BE(r + 10);
    const value = decodeNameString(name, platformId, stringOffset + offset, length).trim();
    if (!value) continue;
    // Preferir Windows inglés (3/0x409), luego cualquier Windows, luego Mac.
    const score = platformId === 3 ? (languageId === 0x409 ? 3 : 2) : 1;
    if (!found[nameId] || found[nameId].score < score) found[nameId] = { score, value };
  }

  let family = (found[16] ?? found[1])?.value;
  if (!family) return null;
  // Sin nombre tipográfico (ID 16), el nombre heredado (ID 1) suele traer el peso:
  // «Source Serif 4 SemiBold». El peso ya viene en OS/2: se quita del nombre.
  if (!found[16]) {
    family = family.replace(new RegExp(`\\s+(${WEIGHT_SUFFIX})$`, 'i'), '').trim() || family;
  }
  const subfamily = (found[17] ?? found[2])?.value ?? '';

  let weight = weightFromWords(subfamily);
  let italic = /italic|oblique/i.test(subfamily);
  const os2 = tables.get('OS/2');
  if (os2 && os2.length >= 64) {
    const w = os2.readUInt16BE(4);
    if (w >= 100 && w <= 1000) weight = Math.min(900, Math.round(w / 100) * 100);
    const fsSelection = os2.readUInt16BE(62);
    if (fsSelection & 0x1) italic = true;
  }
  return { family, weight, style: italic ? 'italic' : 'normal' };
}

/** Lee metadatos de un TTF/OTF/WOFF/WOFF2. Devuelve null si el formato no se reconoce o está dañado. */
export function readSfntFontMetadata(buf: Buffer): FontMetadata | null {
  try {
    const tables = sfntTables(buf) ?? woffTables(buf) ?? woff2Tables(buf);
    return tables ? metadataFromTables(tables) : null;
  } catch {
    return null;
  }
}

export function readFontMetadata(buf: Buffer, filename: string): FontMetadata {
  return readSfntFontMetadata(buf) ?? fontMetadataFromFilename(filename);
}
