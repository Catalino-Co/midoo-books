import type { SectionType } from '$lib/core/domain/section';

export type TocEntrySourceType = 'section' | 'block';

/** part: fila de Parte · section: capítulo/sección · heading: Título 2 dentro de una sección. */
export type TocEntryKind = 'part' | 'section' | 'heading';

export interface TocEntry {
  label: string;
  targetSectionId: string;
  targetSectionType: SectionType;
  pageNumberVisible: string | null;
  orderIndex: number;
  level: number;
  sourceType: TocEntrySourceType;
  kind?: TocEntryKind;
  /** «Capítulo 9», «Parte I» (columna de etiqueta) o null. */
  numberLabel?: string | null;
  /** Nombre sin la etiqueta («Índices con criterio»). */
  name?: string;
  /** Bloque de destino (Títulos 2). */
  targetBlockId?: string | null;
}

/** none: solo secciones · marked: + Títulos 2 marcados «Incluir en índice» · all: + todos los Títulos 2. */
export type TocHeadingsMode = 'none' | 'marked' | 'all';

export interface TocConfig {
  showTitle: boolean;
  titleText: string;
  showDotLeaders: boolean;
  /** Títulos 2 en el índice (segundo nivel). */
  headings: TocHeadingsMode;
  /** Columna con la etiqueta («Capítulo 9») y filas de Parte destacadas. */
  labelColumn: boolean;
}

export const DEFAULT_TOC_CONFIG: TocConfig = {
  showTitle: true,
  titleText: 'Índice',
  showDotLeaders: true,
  headings: 'marked',
  labelColumn: false,
};

export function parseTocConfig(rawJson: string | null | undefined): TocConfig {
  if (!rawJson) return { ...DEFAULT_TOC_CONFIG };
  try {
    const parsed = JSON.parse(rawJson) as Partial<TocConfig>;
    return {
      showTitle: parsed.showTitle ?? DEFAULT_TOC_CONFIG.showTitle,
      titleText: typeof parsed.titleText === 'string' && parsed.titleText.trim() !== ''
        ? parsed.titleText
        : DEFAULT_TOC_CONFIG.titleText,
      showDotLeaders: parsed.showDotLeaders ?? DEFAULT_TOC_CONFIG.showDotLeaders,
      headings: parsed.headings === 'none' || parsed.headings === 'all' || parsed.headings === 'marked'
        ? parsed.headings
        : DEFAULT_TOC_CONFIG.headings,
      labelColumn: typeof parsed.labelColumn === 'boolean' ? parsed.labelColumn : DEFAULT_TOC_CONFIG.labelColumn,
    };
  } catch {
    return { ...DEFAULT_TOC_CONFIG };
  }
}

export function serializeTocConfig(config: TocConfig): string {
  return JSON.stringify(config);
}

