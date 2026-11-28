/**
 * code-content.ts — bloque Código (CODE) y configuración de código del libro.
 *
 * Bloque: el texto (`contentText`) es el código tal cual; `contentJson` guarda
 *   { language: 'sql', variant: 'code' | 'output' | 'error' | 'norun' }.
 *   - code   → código normal (fondo del tema, resaltado de sintaxis).
 *   - norun  → fragmento de sintaxis, no ejecutable (mismo aspecto, marca «sintaxis»).
 *   - error  → ejemplo que falla a propósito (filete de error).
 *   - output → salida o resultado (fondo claro, sin resaltado).
 *
 * Libro (`LayoutSettings.codeConfigJson`): tema oscuro/claro, color de acento,
 * columnas que deben caber en el ancho de la caja de texto (el cuerpo de letra se
 * ajusta a cada formato de página) y cuerpo mínimo legible.
 */

export const CODE_VARIANTS = ['code', 'norun', 'error', 'output'] as const;
export type CodeVariant = (typeof CODE_VARIANTS)[number];

export interface CodeBlockContent {
  /** Lenguaje para el resaltado ('' = sin resaltado). */
  language: string;
  variant: CodeVariant;
}

export const DEFAULT_CODE_CONTENT: CodeBlockContent = { language: '', variant: 'code' };

function parseObject(json: string | null | undefined): Record<string, unknown> {
  if (!json?.trim()) return {};
  try {
    const o = JSON.parse(json) as unknown;
    return o && typeof o === 'object' && !Array.isArray(o) ? (o as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parseCodeContent(json: string | null | undefined): CodeBlockContent {
  const o = parseObject(json);
  const language = typeof o.language === 'string' ? o.language.trim().toLowerCase().slice(0, 40) : '';
  const variant = (CODE_VARIANTS as readonly string[]).includes(o.variant as string) ? (o.variant as CodeVariant) : 'code';
  return { language, variant };
}

export function serializeCodeContent(c: CodeBlockContent): string {
  return JSON.stringify({ language: c.language, variant: c.variant });
}

export function codeVariantLabel(v: CodeVariant): string {
  switch (v) {
    case 'code': return 'Código';
    case 'norun': return 'Sintaxis (no ejecutable)';
    case 'error': return 'Ejemplo con error';
    case 'output': return 'Salida / resultado';
  }
}

/**
 * Lenguaje y variante a partir de la «info» de un bloque ``` de Markdown:
 *   ```sql  ·  ```{.sql .norun}  ·  ```{.sql .error}  ·  ```text  ·  ```console
 */
export function codeContentFromFenceInfo(info: string): CodeBlockContent {
  const raw = info.trim();
  const classes = raw.startsWith('{')
    ? (raw.match(/\.([\w+-]+)/g) ?? []).map(c => c.slice(1).toLowerCase())
    : raw.split(/\s+/).filter(Boolean).map(c => c.toLowerCase());
  let variant: CodeVariant = 'code';
  if (classes.includes('error')) variant = 'error';
  else if (classes.includes('norun')) variant = 'norun';
  const first = classes.find(c => !['error', 'norun', 'output'].includes(c)) ?? '';
  const isOutput = ['text', 'txt', 'output', 'console', 'plaintext', 'plain', 'out'].includes(first) || classes.includes('output');
  if (isOutput) return { language: '', variant: 'output' };
  return { language: first, variant };
}

/** Info de ``` para exportar a Markdown (inversa de codeContentFromFenceInfo). */
export function fenceInfoForCode(c: CodeBlockContent): string {
  if (c.variant === 'output') return 'text';
  if (c.variant === 'error' || c.variant === 'norun') return `{.${c.language || 'text'} .${c.variant}}`;
  return c.language;
}

// ─── Configuración del libro ─────────────────────────────────────────────────

export type CodeTheme = 'dark' | 'light';

export interface CodeConfig {
  theme: CodeTheme;
  /** Filete izquierdo y detalles (hex). */
  accent: string;
  /**
   * Columnas que deben caber en el ancho de la caja: el cuerpo de letra baja hasta
   * que caben (nunca por debajo de `minFontPt` ni por encima del rol «Código»).
   * 0 = sin ajuste: se usa el cuerpo del rol tal cual.
   */
  fitColumns: number;
  minFontPt: number;
  /** Un bloque de hasta estas líneas no se parte entre páginas. */
  keepTogetherLines: number;
  /** Resaltado de sintaxis. */
  highlight: boolean;
}

export const DEFAULT_CODE_CONFIG: CodeConfig = {
  theme: 'dark',
  accent: '#C8642A',
  fitColumns: 80,
  minFontPt: 6.5,
  keepTogetherLines: 24,
  highlight: true,
};

const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function parseCodeConfig(json: string | null | undefined): CodeConfig {
  const o = parseObject(json);
  const d = DEFAULT_CODE_CONFIG;
  return {
    theme: o.theme === 'light' ? 'light' : o.theme === 'dark' ? 'dark' : d.theme,
    accent: typeof o.accent === 'string' && HEX.test(o.accent.trim()) ? o.accent.trim() : d.accent,
    fitColumns: Math.round(clampNum(o.fitColumns, 0, 200, d.fitColumns)),
    minFontPt: clampNum(o.minFontPt, 4, 14, d.minFontPt),
    keepTogetherLines: Math.round(clampNum(o.keepTogetherLines, 0, 200, d.keepTogetherLines)),
    highlight: typeof o.highlight === 'boolean' ? o.highlight : d.highlight,
  };
}

export function serializeCodeConfig(c: CodeConfig): string {
  return JSON.stringify(c);
}

/** Avance de un carácter en fuentes monoespaciadas habituales (em). */
export const MONO_ADVANCE_EM = 0.6;

/**
 * Cuerpo de letra (pt) para que quepan `fitColumns` caracteres en `availableWidthMm`.
 * El resultado nunca supera `rolePt` ni baja de `minFontPt`.
 */
export function fittedCodeFontPt(rolePt: number, availableWidthMm: number, config: CodeConfig): number {
  if (!config.fitColumns || availableWidthMm <= 0) return rolePt;
  const widthPt = (availableWidthMm * 72) / 25.4;
  const fit = widthPt / (config.fitColumns * MONO_ADVANCE_EM);
  const pt = Math.min(rolePt, Math.max(config.minFontPt, fit));
  return Math.floor(pt * 10) / 10;
}
