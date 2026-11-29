import type { DocumentBlock } from '$lib/core/domain/block';
import type { LayoutSettings } from '$lib/core/domain/layout';
import type { DocumentSection, SectionType } from '$lib/core/domain/section';
import { DEFAULT_LAYOUT_SETTINGS } from '$lib/core/domain/layout';
import { resolveBlockColor, resolveBlockLayoutOverrides, type BlockLayoutStyle } from './block-layout';

export const BOOK_STYLE_ROLE_VALUES = [
  'TITLE',
  'HEADING_1',
  'HEADING_2',
  'HEADING_3',
  'HEADING_4',
  'HEADING_5',
  'HEADING_6',
  'PARAGRAPH',
  'LIST',
  'CODE',
  'CALLOUT',
  'TABLE',
  'QUOTE',
  'CENTERED_PHRASE',
  'TOC_ENTRY',
  'CHAPTER_OPENING_LABEL',
  'CHAPTER_OPENING_TITLE',
  'BADGE',
  'VERSE_TEXT',
  'VERSE_REFERENCE',
] as const;

export type BookStyleRole = (typeof BOOK_STYLE_ROLE_VALUES)[number];

export type BookStyleTextAlign = 'left' | 'center' | 'right' | 'justify';
export type BookStyleTextTransform = 'none' | 'uppercase' | 'lowercase' | 'capitalize';

export interface BookStyleDefinition {
  fontSize: number;
  lineHeight: number;
  textAlign: BookStyleTextAlign;
  fontWeight: 400 | 500 | 600 | 700;
  /** null = heredar la fuente del libro (bodyFontFamily / headingFontFamily en LayoutSettings). */
  fontFamily: string | null;
  letterSpacing: number;
  textTransform: BookStyleTextTransform;
  marginTop: number;
  marginBottom: number;
  color: string | null;
  maxWidth: number | null;
  /**
   * Calculados al maquetar, nunca guardados en stylesJson (paragraph-typography.ts):
   * sangría de primera línea en mm y palabras iniciales en versalitas.
   */
  textIndent?: number;
  leadSmallCaps?: number;
}

export type BookStyleMap = Record<BookStyleRole, BookStyleDefinition>;

export interface BookStyleRoleMeta {
  role: BookStyleRole;
  label: string;
  description: string;
  sampleText: string;
  /** Etiqueta del tipo de bloque en el editor de contenido que usa este rol. */
  blockTypeHint?: string;
}

export interface ResolvedBookStyleInfo {
  role: BookStyleRole;
  baseStyle: BookStyleDefinition;
  blockLayout: Partial<BlockLayoutStyle>;
  /** Color propio del bloque (inspector), o null si usa el del estilo. */
  blockColor: string | null;
  finalStyle: BookStyleDefinition;
}

export const BOOK_STYLE_ROLE_CATALOG: BookStyleRoleMeta[] = [
  {
    role: 'TITLE',
    label: 'Título principal',
    description: 'Portada, página de título y aperturas. Usa el bloque H1 en secciones de portada/créditos.',
    sampleText: 'Caminando con el Nazareno',
    blockTypeHint: 'H1 (en portada/créditos)',
  },
  {
    role: 'HEADING_1',
    label: 'Título de sección (H1)',
    description: 'Título principal dentro del flujo de capítulos y secciones de contenido.',
    sampleText: 'Una invitación a caminar.',
    blockTypeHint: 'H1',
  },
  {
    role: 'HEADING_2',
    label: 'Subtítulo (H2)',
    description: 'Subtítulo de segundo nivel dentro de una sección.',
    sampleText: 'Los primeros pasos del relato',
    blockTypeHint: 'H2',
  },
  {
    role: 'HEADING_3',
    label: 'Subtítulo 3 (H3)',
    description: 'Encabezado de tercer nivel. Ideal para títulos de prólogo, epílogo u otras páginas especiales.',
    sampleText: 'Prólogo',
    blockTypeHint: 'H3',
  },
  {
    role: 'HEADING_4',
    label: 'Subtítulo 4 (H4)',
    description: 'Encabezado de cuarto nivel. Para sub-secciones internas o etiquetas de bloque.',
    sampleText: 'Nota del autor',
    blockTypeHint: 'H4',
  },
  {
    role: 'HEADING_5',
    label: 'Subtítulo 5 (H5)',
    description: 'Quinto nivel: apartados menores dentro de un H4. Si no lo cambias, toma fuente, color y alineación del H4, un poco más pequeño.',
    sampleText: 'Ejemplo guiado',
    blockTypeHint: 'H5',
  },
  {
    role: 'HEADING_6',
    label: 'Subtítulo 6 (H6)',
    description: 'Sexto nivel: etiquetas o rótulos breves, en versalitas espaciadas. Si no lo cambias, deriva del H4.',
    sampleText: 'Variante',
    blockTypeHint: 'H6',
  },
  {
    role: 'PARAGRAPH',
    label: 'Párrafo',
    description: 'Texto corrido principal del libro.',
    sampleText: 'Hay historias que comienzan con una mirada, una conversación o un gesto de compasión.',
    blockTypeHint: 'Párrafo',
  },
  {
    role: 'LIST',
    label: 'Lista',
    description: 'Elementos de listas con viñetas, numeradas o de casillas. El margen superior e inferior es el de la lista entera.',
    sampleText: '• Mide antes de optimizar.',
    blockTypeHint: 'Lista',
  },
  {
    role: 'CODE',
    label: 'Código',
    description: 'Bloques de código y salidas. Tamaño máximo: en formatos estrechos baja para que quepan las columnas elegidas en Maqueta → Código. El color y el fondo los da el tema de código.',
    sampleText: 'SELECT orden_id FROM textil.ordenes;',
    blockTypeHint: 'Código',
  },
  {
    role: 'CALLOUT',
    label: 'Caja',
    description: 'Texto dentro de las cajas (nota, cuidado, regla…). Fondo, filete y etiqueta de cada tipo se eligen en Maqueta → Cajas, tablas y figuras.',
    sampleText: 'Mide antes de optimizar: el plan de ejecución manda.',
    blockTypeHint: 'Caja',
  },
  {
    role: 'TABLE',
    label: 'Tabla',
    description: 'Texto de las tablas. Con 4 columnas o más la letra baja un poco (tabla compacta).',
    sampleText: 'RETURNS TABLE · contrato explícito columna por columna',
    blockTypeHint: 'Tabla',
  },
  {
    role: 'QUOTE',
    label: 'Cita',
    description: 'Cita o texto destacado dentro del flujo.',
    sampleText: '”Cada encuentro con Él fue una semilla de eternidad sembrada en tierra humana.”',
    blockTypeHint: 'Cita',
  },
  {
    role: 'CENTERED_PHRASE',
    label: 'Línea centrada',
    description: 'Línea breve centrada para dedicatorias o separadores.',
    sampleText: 'Para quienes siguen caminando con fe.',
    blockTypeHint: 'Centro',
  },
  {
    role: 'TOC_ENTRY',
    label: 'Entrada de índice',
    description: 'Entrada de índice / tabla de contenidos.',
    sampleText: 'Prólogo ..................................... iii',
  },
  {
    role: 'CHAPTER_OPENING_LABEL',
    label: 'Etiqueta de apertura de capítulo',
    description: 'Etiqueta corta del hero de apertura.',
    sampleText: 'Capítulo 1',
  },
  {
    role: 'CHAPTER_OPENING_TITLE',
    label: 'Título de apertura de capítulo',
    description: 'Título principal de la apertura de capítulo.',
    sampleText: 'El llamado en la orilla',
  },
  {
    role: 'BADGE',
    label: 'Etiqueta (Día N)',
    description: 'Texto de la etiqueta enmarcada que abre cada día o lección. La forma y colores se eligen en el bloque.',
    sampleText: 'Día 1',
    blockTypeHint: 'Etiqueta',
  },
  {
    role: 'VERSE_TEXT',
    label: 'Cita bíblica: texto',
    description: 'Texto del versículo dentro del bloque «Cita bíblica».',
    sampleText: '«Venid en pos de mí, y os haré pescadores de hombres.»',
    blockTypeHint: 'Cita bíblica',
  },
  {
    role: 'VERSE_REFERENCE',
    label: 'Cita bíblica: referencia',
    description: 'Referencia (libro, capítulo y versículo) del bloque «Cita bíblica».',
    sampleText: 'Mateo 4,19',
    blockTypeHint: 'Cita bíblica',
  },
];

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function isTextAlign(value: unknown): value is BookStyleTextAlign {
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify';
}

function isFontWeight(value: unknown): value is BookStyleDefinition['fontWeight'] {
  return value === 400 || value === 500 || value === 600 || value === 700;
}

function isTextTransform(value: unknown): value is BookStyleTextTransform {
  return value === 'none' || value === 'uppercase' || value === 'lowercase' || value === 'capitalize';
}

function normalizeStyleDefinition(
  base: BookStyleDefinition,
  raw: Partial<BookStyleDefinition> | undefined,
): BookStyleDefinition {
  const fontSize = typeof raw?.fontSize === 'number' ? raw.fontSize : base.fontSize;
  const lineHeight = typeof raw?.lineHeight === 'number' ? raw.lineHeight : base.lineHeight;
  const letterSpacing = typeof raw?.letterSpacing === 'number' ? raw.letterSpacing : base.letterSpacing;
  const marginTop = typeof raw?.marginTop === 'number' ? raw.marginTop : base.marginTop;
  const marginBottom = typeof raw?.marginBottom === 'number' ? raw.marginBottom : base.marginBottom;
  const color = typeof raw?.color === 'string'
    ? raw.color.trim() || null
    : raw?.color === null
      ? null
      : base.color;
  const maxWidth = typeof raw?.maxWidth === 'number' ? raw.maxWidth : raw?.maxWidth === null ? null : base.maxWidth;

  // fontFamily: null = heredar; string vacío se trata como null
  const fontFamily = 'fontFamily' in (raw ?? {})
    ? (typeof raw?.fontFamily === 'string' ? raw.fontFamily.trim() || null : null)
    : base.fontFamily;

  return {
    fontSize: clamp(fontSize, 8, 72),
    lineHeight: clamp(lineHeight, 1, 2.4),
    textAlign: isTextAlign(raw?.textAlign) ? raw.textAlign : base.textAlign,
    fontWeight: isFontWeight(raw?.fontWeight) ? raw.fontWeight : base.fontWeight,
    fontFamily,
    letterSpacing: clamp(letterSpacing, -0.1, 0.4),
    textTransform: isTextTransform(raw?.textTransform) ? raw.textTransform : base.textTransform,
    // Hasta 240 pt: la apertura de capítulo de una novela baja el título a un tercio de página.
    marginTop: clamp(marginTop, 0, 240),
    marginBottom: clamp(marginBottom, 0, 72),
    color,
    maxWidth: maxWidth == null ? null : clamp(maxWidth, 20, 100),
  };
}

/**
 * H5 y H6 por defecto, derivados del H4 del libro: misma fuente, color y alineación,
 * algo más pequeños; el H6 en mayúsculas espaciadas. Así un libro que ya tenía estilos
 * (sin H5/H6 guardados) los recibe coherentes con su diseño.
 */
export function deriveMinorHeadingStyle(h4: BookStyleDefinition, level: 5 | 6): BookStyleDefinition {
  const scale = level === 5 ? 0.95 : 0.88;
  return {
    ...h4,
    fontSize: Math.max(8, Math.round(h4.fontSize * scale * 10) / 10),
    fontWeight: h4.fontWeight >= 600 ? h4.fontWeight : 600,
    letterSpacing: level === 6 ? Math.max(h4.letterSpacing, 0.08) : h4.letterSpacing,
    textTransform: level === 6 ? 'uppercase' : h4.textTransform === 'uppercase' ? 'none' : h4.textTransform,
    marginTop: Math.round(h4.marginTop * 0.9 * 10) / 10,
    marginBottom: h4.marginBottom,
  };
}

export function buildDefaultBookStyles(
  settings: Pick<LayoutSettings, 'bodyFontSize' | 'bodyLineHeight' | 'paragraphSpacing'>,
): BookStyleMap {
  const base = buildBaseDefaultBookStyles(settings);
  return {
    ...base,
    HEADING_5: deriveMinorHeadingStyle(base.HEADING_4, 5),
    HEADING_6: deriveMinorHeadingStyle(base.HEADING_4, 6),
  };
}

function buildBaseDefaultBookStyles(
  settings: Pick<LayoutSettings, 'bodyFontSize' | 'bodyLineHeight' | 'paragraphSpacing'>,
): Omit<BookStyleMap, 'HEADING_5' | 'HEADING_6'> {
  const bodySize = settings.bodyFontSize ?? DEFAULT_LAYOUT_SETTINGS.bodyFontSize;
  const bodyLineHeight = settings.bodyLineHeight ?? DEFAULT_LAYOUT_SETTINGS.bodyLineHeight;
  const paragraphSpacing = settings.paragraphSpacing ?? DEFAULT_LAYOUT_SETTINGS.paragraphSpacing;

  return {
    TITLE: {
      fontSize: Math.round(bodySize * 2.2 * 10) / 10,
      lineHeight: 1.14,
      textAlign: 'center',
      fontWeight: 700,
      fontFamily: null,
      letterSpacing: 0.01,
      textTransform: 'none',
      marginTop: 10,
      marginBottom: 12,
      color: null,
      maxWidth: 82,
    },
    HEADING_1: {
      fontSize: Math.round(bodySize * 1.7 * 10) / 10,
      lineHeight: 1.18,
      textAlign: 'left',
      fontWeight: 700,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 10,
      marginBottom: 8,
      color: null,
      maxWidth: null,
    },
    HEADING_2: {
      fontSize: Math.round(bodySize * 1.32 * 10) / 10,
      lineHeight: 1.22,
      textAlign: 'left',
      fontWeight: 600,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 8,
      marginBottom: 6,
      color: null,
      maxWidth: null,
    },
    HEADING_3: {
      fontSize: Math.round(bodySize * 1.15 * 10) / 10,
      lineHeight: 1.3,
      textAlign: 'left',
      fontWeight: 600,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 6,
      marginBottom: 4,
      color: null,
      maxWidth: null,
    },
    HEADING_4: {
      fontSize: Math.round(bodySize * 1.0 * 10) / 10,
      lineHeight: 1.35,
      textAlign: 'left',
      fontWeight: 600,
      fontFamily: null,
      letterSpacing: 0.04,
      textTransform: 'none',
      marginTop: 5,
      marginBottom: 3,
      color: null,
      maxWidth: null,
    },
    PARAGRAPH: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      textAlign: 'justify',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: paragraphSpacing,
      color: null,
      maxWidth: null,
    },
    LIST: {
      fontSize: bodySize,
      lineHeight: bodyLineHeight,
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: paragraphSpacing,
      color: null,
      maxWidth: null,
    },
    CODE: {
      fontSize: Math.round(bodySize * 0.78 * 10) / 10,
      lineHeight: 1.42,
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: Math.max(4, paragraphSpacing),
      marginBottom: Math.max(6, paragraphSpacing + 2),
      color: null,
      maxWidth: null,
    },
    CALLOUT: {
      fontSize: Math.round(bodySize * 0.93 * 10) / 10,
      lineHeight: Math.max(1.3, bodyLineHeight - 0.05),
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: Math.max(8, paragraphSpacing + 3),
      marginBottom: Math.max(10, paragraphSpacing + 5),
      color: null,
      maxWidth: null,
    },
    TABLE: {
      fontSize: Math.round(bodySize * 0.85 * 10) / 10,
      lineHeight: 1.35,
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: Math.max(6, paragraphSpacing + 2),
      marginBottom: Math.max(9, paragraphSpacing + 4),
      color: null,
      maxWidth: null,
    },
    QUOTE: {
      fontSize: Math.round(bodySize * 1.05 * 10) / 10,
      lineHeight: Math.min(2.2, bodyLineHeight + 0.03),
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 6,
      marginBottom: 8,
      color: '#4b4b54',
      maxWidth: 86,
    },
    CENTERED_PHRASE: {
      fontSize: Math.round(bodySize * 1.08 * 10) / 10,
      lineHeight: Math.min(2.2, bodyLineHeight + 0.05),
      textAlign: 'center',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0.01,
      textTransform: 'none',
      marginTop: 10,
      marginBottom: 10,
      color: null,
      maxWidth: 72,
    },
    TOC_ENTRY: {
      fontSize: Math.round(bodySize * 0.95 * 10) / 10,
      lineHeight: 1.24,
      textAlign: 'left',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 2,
      marginBottom: 2,
      color: null,
      maxWidth: null,
    },
    CHAPTER_OPENING_LABEL: {
      fontSize: Math.max(10, Math.round(bodySize * 0.95 * 10) / 10),
      lineHeight: 1.2,
      textAlign: 'left',
      fontWeight: 500,
      fontFamily: null,
      letterSpacing: 0.08,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: 4,
      color: null,
      maxWidth: 76,
    },
    CHAPTER_OPENING_TITLE: {
      fontSize: Math.round(bodySize * 2.1 * 10) / 10,
      lineHeight: 1.1,
      textAlign: 'left',
      fontWeight: 700,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: 0,
      color: null,
      maxWidth: 78,
    },
    BADGE: {
      fontSize: Math.round(bodySize * 1.05 * 10) / 10,
      lineHeight: 1.3,
      textAlign: 'center',
      fontWeight: 700,
      fontFamily: null,
      letterSpacing: 0.02,
      textTransform: 'none',
      marginTop: 2,
      marginBottom: 14,
      color: null,
      maxWidth: null,
    },
    VERSE_TEXT: {
      fontSize: bodySize,
      lineHeight: Math.min(2.2, bodyLineHeight),
      textAlign: 'center',
      fontWeight: 400,
      fontFamily: null,
      letterSpacing: 0,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: 4,
      color: null,
      maxWidth: 82,
    },
    VERSE_REFERENCE: {
      fontSize: Math.round(bodySize * 1.15 * 10) / 10,
      lineHeight: 1.3,
      textAlign: 'center',
      fontWeight: 700,
      fontFamily: null,
      letterSpacing: 0.01,
      textTransform: 'none',
      marginTop: 0,
      marginBottom: 0,
      color: null,
      maxWidth: null,
    },
  };
}

export function resolveBookStyles(
  settings: Pick<LayoutSettings, 'bodyFontSize' | 'bodyLineHeight' | 'paragraphSpacing' | 'stylesJson'>,
): BookStyleMap {
  const defaults = buildDefaultBookStyles(settings);
  if (!settings.stylesJson?.trim()) return defaults;

  try {
    const raw = JSON.parse(settings.stylesJson) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return defaults;
    const root = raw as Record<string, unknown>;
    const resolved = {} as BookStyleMap;

    for (const role of BOOK_STYLE_ROLE_VALUES) {
      const roleRaw = root[role];
      const partial = roleRaw && typeof roleRaw === 'object' && !Array.isArray(roleRaw)
        ? roleRaw as Partial<BookStyleDefinition>
        : undefined;
      // H5/H6 sin guardar: se derivan del H4 ya resuelto (orden de BOOK_STYLE_ROLE_VALUES).
      const base = role === 'HEADING_5' ? deriveMinorHeadingStyle(resolved.HEADING_4, 5)
        : role === 'HEADING_6' ? deriveMinorHeadingStyle(resolved.HEADING_4, 6)
        : defaults[role];
      resolved[role] = normalizeStyleDefinition(base, partial);
    }

    return resolved;
  } catch {
    return defaults;
  }
}

export function serializeBookStyles(styles: BookStyleMap): string {
  const normalized = {} as Record<BookStyleRole, BookStyleDefinition>;
  for (const role of BOOK_STYLE_ROLE_VALUES) {
    normalized[role] = normalizeStyleDefinition(styles[role], styles[role]);
  }
  return JSON.stringify(normalized);
}

export function cloneBookStyles(styles: BookStyleMap): BookStyleMap {
  return JSON.parse(JSON.stringify(styles)) as BookStyleMap;
}

export function bookStyleRoleLabel(role: BookStyleRole): string {
  return BOOK_STYLE_ROLE_CATALOG.find(entry => entry.role === role)?.label ?? role;
}

export function bookStyleRoleDescription(role: BookStyleRole): string {
  return BOOK_STYLE_ROLE_CATALOG.find(entry => entry.role === role)?.description ?? '';
}

export function bookStyleRoleSampleText(role: BookStyleRole): string {
  return BOOK_STYLE_ROLE_CATALOG.find(entry => entry.role === role)?.sampleText ?? role;
}

export function resolveBookStyleRoleForBlock(
  sectionType: SectionType | null | undefined,
  block: Pick<DocumentBlock, 'blockType'>,
): BookStyleRole | null {
  if (
    block.blockType === 'CENTERED_PHRASE'
    && (
      sectionType === 'TITLE_PAGE'
      || sectionType === 'CREDITS'
      || sectionType === 'RIGHTS'
      || sectionType === 'DEDICATION'
      || sectionType === 'COLOPHON'
    )
  ) {
    return 'TITLE';
  }

  if (
    block.blockType === 'HEADING_1'
    && (
      sectionType === 'TITLE_PAGE'
      || sectionType === 'COVER'
      || sectionType === 'CREDITS'
      || sectionType === 'RIGHTS'
      || sectionType === 'DEDICATION'
    )
  ) {
    return 'TITLE';
  }

  switch (block.blockType) {
    case 'HEADING_1': return 'HEADING_1';
    case 'HEADING_2': return 'HEADING_2';
    case 'HEADING_3': return 'HEADING_3';
    case 'HEADING_4': return 'HEADING_4';
    case 'HEADING_5': return 'HEADING_5';
    case 'HEADING_6': return 'HEADING_6';
    case 'PARAGRAPH': return 'PARAGRAPH';
    case 'LIST': return 'LIST';
    case 'CODE': return 'CODE';
    case 'CALLOUT': return 'CALLOUT';
    case 'TABLE': return 'TABLE';
    case 'QUOTE': return 'QUOTE';
    case 'CENTERED_PHRASE': return 'CENTERED_PHRASE';
    case 'BADGE': return 'BADGE';
    case 'VERSE': return 'VERSE_TEXT';
    default: return null;
  }
}

function widthModeToMaxWidth(widthMode: BlockLayoutStyle['widthMode']): number | null {
  switch (widthMode) {
    case 'narrow': return 72;
    case 'medium': return 86;
    default: return null;
  }
}

function emphasisOverlay(style: BookStyleDefinition, emphasis: BlockLayoutStyle['emphasis']): Partial<BookStyleDefinition> {
  switch (emphasis) {
    case 'strong':
      return {
        fontWeight: style.fontWeight >= 700 ? style.fontWeight : 700,
      };
    case 'muted':
      return {
        color: style.color ?? '#5d5d68',
      };
    default:
      return {};
  }
}

export function resolveEffectiveBookStyleInfoForBlock(
  settings: Pick<LayoutSettings, 'bodyFontSize' | 'bodyLineHeight' | 'paragraphSpacing' | 'stylesJson'>,
  section: Pick<DocumentSection, 'sectionType'> | null | undefined,
  block: Pick<DocumentBlock, 'blockType' | 'metadataJson' | 'styleVariant'>,
): ResolvedBookStyleInfo | null {
  const role = resolveBookStyleRoleForBlock(section?.sectionType ?? null, block);
  if (!role) return null;
  const base = resolveBookStyles(settings)[role];
  const blockLayout = resolveBlockLayoutOverrides(block as DocumentBlock);
  const widthMaxWidth = blockLayout.widthMode ? widthModeToMaxWidth(blockLayout.widthMode) : undefined;
  const emphasis = blockLayout.emphasis ? emphasisOverlay(base, blockLayout.emphasis) : {};
  // Letra de derechos (página legal, créditos): cuerpo menor, como la letra pequeña.
  const smallPrint: Partial<BookStyleDefinition> = block.styleVariant === 'rights' && block.blockType === 'PARAGRAPH'
    ? { fontSize: Math.max(7, Math.round(base.fontSize * 0.8 * 10) / 10), lineHeight: Math.min(base.lineHeight, 1.45) }
    : {};
  // Color propio del bloque: manda sobre el del estilo y sobre el énfasis «Suave».
  const blockColor = resolveBlockColor(block);
  const finalStyle: BookStyleDefinition = {
    ...base,
    textAlign: blockLayout.textAlign ?? base.textAlign,
    maxWidth: widthMaxWidth !== undefined ? widthMaxWidth : base.maxWidth,
    ...emphasis,
    ...smallPrint,
    ...(blockColor ? { color: blockColor } : {}),
  };

  return {
    role,
    baseStyle: base,
    blockLayout,
    blockColor,
    finalStyle,
  };
}

export function resolveEffectiveBookStyleForBlock(
  settings: Pick<LayoutSettings, 'bodyFontSize' | 'bodyLineHeight' | 'paragraphSpacing' | 'stylesJson'>,
  section: Pick<DocumentSection, 'sectionType'> | null | undefined,
  block: Pick<DocumentBlock, 'blockType' | 'metadataJson' | 'styleVariant'>,
): BookStyleDefinition | null {
  return resolveEffectiveBookStyleInfoForBlock(settings, section, block)?.finalStyle ?? null;
}

export function buildResolvedBookStyleDebug(info: ResolvedBookStyleInfo): string {
  return [
    `rol=${info.role}`,
    `base(size=${info.baseStyle.fontSize}, lh=${info.baseStyle.lineHeight}, align=${info.baseStyle.textAlign})`,
    `override(align=${info.blockLayout.textAlign ?? '-'}, width=${info.blockLayout.widthMode ?? '-'}, emphasis=${info.blockLayout.emphasis ?? '-'}, color=${info.blockColor ?? '-'})`,
    `final(size=${info.finalStyle.fontSize}, lh=${info.finalStyle.lineHeight}, align=${info.finalStyle.textAlign}, maxWidth=${info.finalStyle.maxWidth ?? '-'}, weight=${info.finalStyle.fontWeight})`,
  ].join(' · ');
}

export function buildBookStyleCss(
  style: BookStyleDefinition,
  options: {
    includeMargins?: boolean;
    includeMaxWidth?: boolean;
  } = {},
): string {
  const parts = [
    `font-size:${style.fontSize}pt`,
    `line-height:${style.lineHeight}`,
    `text-align:${style.textAlign}`,
    `font-weight:${style.fontWeight}`,
    `letter-spacing:${style.letterSpacing}em`,
    `text-transform:${style.textTransform ?? 'none'}`,
  ];
  // Comillas simples: este CSS también va dentro de style="…" en HTML generado a mano.
  if (style.fontFamily) parts.push(`font-family:${style.fontFamily.replace(/"/g, "'")}`);
  if (options.includeMargins !== false) {
    parts.push(`margin-top:${style.marginTop}pt`);
    parts.push(`margin-bottom:${style.marginBottom}pt`);
  }
  if (style.color) parts.push(`color:${style.color}`);
  if (style.textIndent && style.textIndent > 0) parts.push(`text-indent:${style.textIndent}mm`);
  if (options.includeMaxWidth !== false && style.maxWidth != null) {
    parts.push(`max-width:${style.maxWidth}%`);
    if (style.textAlign === 'right') {
      parts.push('margin-inline:auto 0');
    } else if (style.textAlign === 'left') {
      parts.push('margin-inline:0 auto');
    } else {
      parts.push('margin-inline:auto');
    }
  }
  return parts.join(';');
}
