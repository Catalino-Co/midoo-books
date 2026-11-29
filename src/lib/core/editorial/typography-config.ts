/**
 * typography-config.ts — tipografía del texto corrido (layout_settings.typography_config_json, v18).
 *
 * La sangría en sí es `LayoutSettings.firstLineIndent` (mm). Aquí van las reglas:
 *   indentFirstParagraph  sangrar también el primer párrafo tras un título, separador,
 *                         imagen… (por defecto no, como en la mayoría de novelas).
 *   chapterOpening        'small-caps': las primeras palabras del primer párrafo de cada
 *                         capítulo en versalitas (y ese párrafo sin sangría).
 *   smallCapsWords        cuántas palabras van en versalitas.
 */

export type ChapterOpeningStyle = 'none' | 'small-caps';

export interface TypographyConfig {
  indentFirstParagraph: boolean;
  chapterOpening: ChapterOpeningStyle;
  smallCapsWords: number;
}

export const DEFAULT_TYPOGRAPHY_CONFIG: TypographyConfig = {
  indentFirstParagraph: false,
  chapterOpening: 'none',
  smallCapsWords: 4,
};

export function parseTypographyConfig(json: string | null | undefined): TypographyConfig {
  let o: Record<string, unknown> = {};
  if (json?.trim()) {
    try {
      const v = JSON.parse(json) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) o = v as Record<string, unknown>;
    } catch { /* valores por defecto */ }
  }
  const d = DEFAULT_TYPOGRAPHY_CONFIG;
  const words = typeof o.smallCapsWords === 'number' && Number.isFinite(o.smallCapsWords) ? Math.round(o.smallCapsWords) : d.smallCapsWords;
  return {
    indentFirstParagraph: typeof o.indentFirstParagraph === 'boolean' ? o.indentFirstParagraph : d.indentFirstParagraph,
    chapterOpening: o.chapterOpening === 'small-caps' ? 'small-caps' : 'none',
    smallCapsWords: Math.min(12, Math.max(1, words)),
  };
}

export function serializeTypographyConfig(c: TypographyConfig): string {
  return JSON.stringify(c);
}
