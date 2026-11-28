import { describe, expect, it } from 'vitest';
import { deflateSync, brotliCompressSync } from 'node:zlib';
import { fontMetadataFromFilename, isFontExtension, readFontMetadata, readSfntFontMetadata } from './font-metadata';

// ── Fuente sintética: tablas 'name' y 'OS/2' mínimas ─────────────────────────
function nameTable(records: [number, string][]): Buffer {
  const strings = records.map(([, v]) => Buffer.from(v, 'utf16le').swap16());
  const header = Buffer.alloc(6 + records.length * 12);
  header.writeUInt16BE(0, 0);
  header.writeUInt16BE(records.length, 2);
  header.writeUInt16BE(header.length, 4);
  let off = 0;
  records.forEach(([id], i) => {
    const r = 6 + i * 12;
    header.writeUInt16BE(3, r); header.writeUInt16BE(1, r + 2); header.writeUInt16BE(0x409, r + 4);
    header.writeUInt16BE(id, r + 6); header.writeUInt16BE(strings[i].length, r + 8); header.writeUInt16BE(off, r + 10);
    off += strings[i].length;
  });
  return Buffer.concat([header, ...strings]);
}
function os2Table(weight: number, italic: boolean): Buffer {
  const b = Buffer.alloc(96);
  b.writeUInt16BE(4, 0); b.writeUInt16BE(weight, 4); b.writeUInt16BE(italic ? 0x1 : 0x40, 62);
  return b;
}
function sfnt(tables: [string, Buffer][]): Buffer {
  const head = Buffer.alloc(12 + tables.length * 16);
  head.writeUInt32BE(0x00010000, 0); head.writeUInt16BE(tables.length, 4);
  let off = head.length; const bodies: Buffer[] = [];
  tables.forEach(([tag, data], i) => {
    const r = 12 + i * 16;
    head.write(tag, r, 'latin1'); head.writeUInt32BE(off, r + 8); head.writeUInt32BE(data.length, r + 12);
    const padded = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4)]);
    bodies.push(padded); off += padded.length;
  });
  return Buffer.concat([head, ...bodies]);
}
function woff(tables: [string, Buffer][]): Buffer {
  const head = Buffer.alloc(44 + tables.length * 20);
  head.write('wOFF', 0, 'latin1'); head.writeUInt32BE(0x00010000, 4); head.writeUInt16BE(tables.length, 12);
  let off = head.length; const bodies: Buffer[] = [];
  tables.forEach(([tag, data], i) => {
    const comp = deflateSync(data); const use = comp.length < data.length ? comp : data;
    const r = 44 + i * 20;
    head.write(tag, r, 'latin1'); head.writeUInt32BE(off, r + 4); head.writeUInt32BE(use.length, r + 8); head.writeUInt32BE(data.length, r + 12);
    const padded = Buffer.concat([use, Buffer.alloc((4 - (use.length % 4)) % 4)]);
    bodies.push(padded); off += padded.length;
  });
  return Buffer.concat([head, ...bodies]);
}
function woff2(tables: [string, Buffer][]): Buffer {
  const known: Record<string, number> = { name: 5, 'OS/2': 6, head: 1 };
  const dir: number[] = [];
  for (const [tag, data] of tables) {
    // name/OS2: versión de transformación 0 = sin transformar; longitud en UIntBase128
    if (tag in known) dir.push(known[tag]); else { dir.push(0x3f, ...Buffer.from(tag, 'latin1')); }
    const n = data.length; const bytes: number[] = [];
    let v = n; do { bytes.unshift(v & 0x7f); v = Math.floor(v / 128); } while (v > 0);
    dir.push(...bytes.map((b, i) => (i < bytes.length - 1 ? b | 0x80 : b)));
  }
  const stream = brotliCompressSync(Buffer.concat(tables.map(([, d]) => d)));
  const head = Buffer.alloc(48);
  head.write('wOF2', 0, 'latin1'); head.writeUInt32BE(0x00010000, 4); head.writeUInt16BE(tables.length, 12);
  head.writeUInt32BE(stream.length, 20);
  return Buffer.concat([head, Buffer.from(dir), stream]);
}
const TABLES = (): [string, Buffer][] => [
  ['zzzz', Buffer.alloc(300, 7)], // tabla desconocida antes, para probar offsets
  ['name', nameTable([[1, 'Test Sans SemiBold'], [2, 'Italic']])],
  ['OS/2', os2Table(600, true)],
];
const EXPECTED = { family: 'Test Sans', weight: 600, style: 'italic' };

describe('fontMetadataFromFilename', () => {
  it.each([
    ['Quattrocento-Regular.ttf',        'Quattrocento',        400, 'normal'],
    ['Quattrocento-Bold.ttf',           'Quattrocento',        700, 'normal'],
    ['EBGaramond-SemiBoldItalic.otf',   'EB Garamond',         600, 'italic'],
    ['GlacialIndifference-Regular.otf', 'Glacial Indifference', 400, 'normal'],
    ['CourierPrime_Italic.woff2',       'Courier Prime',       400, 'italic'],
    ['Belleza.woff',                    'Belleza',             400, 'normal'],
  ])('%s → %s %i %s', (file, family, weight, style) => {
    expect(fontMetadataFromFilename(file)).toEqual({ family, weight, style });
  });
});

describe('readSfntFontMetadata (contenido del archivo)', () => {
  it('lee TTF sin comprimir y quita el peso del nombre heredado', () => {
    expect(readSfntFontMetadata(sfnt(TABLES()))).toEqual(EXPECTED);
  });
  it('lee WOFF (tablas con zlib)', () => {
    expect(readSfntFontMetadata(woff(TABLES()))).toEqual(EXPECTED);
  });
  it('lee WOFF2 (flujo brotli)', () => {
    expect(readSfntFontMetadata(woff2(TABLES()))).toEqual(EXPECTED);
  });
  it('prefiere el nombre tipográfico (ID 16) y lo deja intacto', () => {
    const t: [string, Buffer][] = [['name', nameTable([[1, 'Lora Medium'], [2, 'Regular'], [16, 'Lora'], [17, 'Medium']])], ['OS/2', os2Table(500, false)]];
    expect(readSfntFontMetadata(woff(t))).toEqual({ family: 'Lora', weight: 500, style: 'normal' });
  });
  it('devuelve null con un WOFF2 dañado', () => {
    const bad = woff2(TABLES()); bad.fill(0, 60);
    expect(readSfntFontMetadata(bad)).toBeNull();
  });
});

describe('fontMetadataFromFilename (convención fontsource)', () => {
  it.each([
    ['source-serif-4-latin-700-italic.woff',     'Source Serif 4', 700, 'italic'],
    ['jetbrains-mono-latin-ext-400-normal.woff', 'Jetbrains Mono', 400, 'normal'],
    ['inter-latin-600-normal.woff2',             'Inter',          600, 'normal'],
  ])('%s → %s %i %s', (file, family, weight, style) => {
    expect(fontMetadataFromFilename(file)).toEqual({ family, weight, style });
  });
});

describe('readFontMetadata', () => {
  it('usa el nombre de archivo si el contenido no es TTF/OTF', () => {
    const woff2 = Buffer.from('wOF2-no-es-sfnt');
    expect(readFontMetadata(woff2, 'Lora-BoldItalic.woff2')).toEqual({ family: 'Lora', weight: 700, style: 'italic' });
  });
});

describe('isFontExtension', () => {
  it('reconoce ttf/otf/woff/woff2 sin importar mayúsculas', () => {
    expect(['.TTF', '.otf', '.woff', '.Woff2'].every(isFontExtension)).toBe(true);
    expect(isFontExtension('.png')).toBe(false);
  });
});
