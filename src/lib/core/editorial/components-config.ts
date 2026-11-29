/**
 * components-config.ts — aspecto de cajas, tablas y figuras del libro.
 *
 * Vive en `LayoutSettings.componentsConfigJson` (migración v17; Maqueta → Cajas,
 * tablas y figuras). Todo tiene valores por defecto: un libro sin configuración se
 * ve bien. Los tipos de caja que no están en la configuración usan el aspecto de
 * «nota» con su nombre en mayúsculas como etiqueta.
 */

export const CALLOUT_STYLES = ['bar', 'box', 'top', 'inverted'] as const;
export type CalloutStyle = (typeof CALLOUT_STYLES)[number];

export interface CalloutKindStyle {
  /** Etiqueta visible («NOTA», «CUIDADO»…). */
  label: string;
  /** Fondo (hex). */
  background: string;
  /** Filete (hex). */
  border: string;
  /** Color de la etiqueta (hex). */
  labelColor: string;
  /** Color del texto (hex) o null = el del libro. */
  text: string | null;
  /** bar: filete a la izquierda · box: recuadro fino + filete · top: filete arriba · inverted: fondo oscuro. */
  style: CalloutStyle;
}

export type FigureNumbering = 'none' | 'book' | 'chapter';
export type CaptionStyle = 'centered' | 'bar';

export interface ComponentsConfig {
  callouts: Record<string, CalloutKindStyle>;
  /** Orden de los tipos en el editor. */
  calloutOrder: string[];
  table: {
    headerBackground: string;
    headerColor: string;
    /** Fondo de las filas pares (hex) o null = sin bandas. */
    stripe: string | null;
    rule: string;
  };
  /** Páginas de Parte (sección PART). */
  parts: {
    background: string;
    accent: string;
    labelColor: string;
    titleColor: string;
    subtitleColor: string;
    rule: string;
    listText: string;
  };
  /** Títulos de capítulo «Capítulo 9 — Nombre»: tal cual o partidos en etiqueta + nombre + filete. */
  headings: {
    chapterStyle: 'plain' | 'split';
    labelColor: string;
    ruleColor: string;
    /** Filete bajo el título partido (libro técnico sí; novela no). */
    rule: boolean;
  };
  figures: {
    numbering: FigureNumbering;
    /** «Figura», «Fig.», «Ilustración»… */
    label: string;
    captionStyle: CaptionStyle;
    accent: string;
  };
}

/** Los nueve tipos del libro técnico de referencia (editables). */
export const DEFAULT_CALLOUTS: Record<string, CalloutKindStyle> = {
  nota:       { label: 'NOTA', background: '#F2F5F8', border: '#7F94A8', labelColor: '#5F7489', text: null, style: 'bar' },
  importante: { label: 'IMPORTANTE', background: '#EAF2F9', border: '#2E5E7E', labelColor: '#2E5E7E', text: null, style: 'bar' },
  cuidado:    { label: 'CUIDADO', background: '#FCEFE6', border: '#C0492B', labelColor: '#B2401F', text: null, style: 'bar' },
  desdecero:  { label: 'SI EMPIEZAS DESDE CERO', background: '#EEF6F1', border: '#3D8B63', labelColor: '#2F7550', text: null, style: 'bar' },
  regla:      { label: 'REGLA', background: '#1F3A5F', border: '#C8642A', labelColor: '#F2B880', text: '#F1F5F9', style: 'inverted' },
  produccion: { label: 'EN LA PRÁCTICA', background: '#FBF1E7', border: '#C8642A', labelColor: '#A4521F', text: null, style: 'bar' },
  ia:         { label: 'IA: ÚSALA CON CRITERIO', background: '#F1EEF9', border: '#6B55B5', labelColor: '#5A44A3', text: null, style: 'bar' },
  resumen:    { label: 'EN RESUMEN', background: '#F4F6F8', border: '#1F3A5F', labelColor: '#1F3A5F', text: null, style: 'top' },
  proposito:  { label: 'EN ESTE CAPÍTULO', background: '#F7F9FB', border: '#C8642A', labelColor: '#C8642A', text: null, style: 'box' },
};

export const DEFAULT_COMPONENTS_CONFIG: ComponentsConfig = {
  callouts: DEFAULT_CALLOUTS,
  calloutOrder: Object.keys(DEFAULT_CALLOUTS),
  table: { headerBackground: '#1F3A5F', headerColor: '#FFFFFF', stripe: '#F6F8FA', rule: '#D5DEE7' },
  parts: {
    background: '#13243A', accent: '#E08A3C', labelColor: '#F2B880', titleColor: '#FFFFFF',
    subtitleColor: '#B8CADB', rule: '#34506F', listText: '#E6EEF6',
  },
  headings: { chapterStyle: 'plain', labelColor: '#C8642A', ruleColor: '#C8642A', rule: true },
  figures: { numbering: 'none', label: 'Figura', captionStyle: 'centered', accent: '#C8642A' },
};

const HEX = /^#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?$/;
const hex = (v: unknown, fb: string) => (typeof v === 'string' && HEX.test(v.trim()) ? v.trim() : fb);
const hexOrNull = (v: unknown, fb: string | null) => (v === null ? null : typeof v === 'string' && HEX.test(v.trim()) ? v.trim() : fb);

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Clave de tipo normalizada: minúsculas, sin acentos ni espacios. */
export function normalizeCalloutKind(kind: string): string {
  return kind.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '').slice(0, 40) || 'nota';
}

function parseKind(raw: unknown, fb: CalloutKindStyle): CalloutKindStyle {
  const o = obj(raw);
  return {
    label: typeof o.label === 'string' && o.label.trim() ? o.label.trim().slice(0, 60) : fb.label,
    background: hex(o.background, fb.background),
    border: hex(o.border, fb.border),
    labelColor: hex(o.labelColor, fb.labelColor),
    text: hexOrNull(o.text, fb.text),
    style: (CALLOUT_STYLES as readonly string[]).includes(o.style as string) ? (o.style as CalloutStyle) : fb.style,
  };
}

export function parseComponentsConfig(json: string | null | undefined): ComponentsConfig {
  let root: Record<string, unknown> = {};
  if (json?.trim()) {
    try { root = obj(JSON.parse(json)); } catch { root = {}; }
  }
  const d = DEFAULT_COMPONENTS_CONFIG;
  const rawCallouts = obj(root.callouts);
  const callouts: Record<string, CalloutKindStyle> = {};
  for (const [k, v] of Object.entries(d.callouts)) callouts[k] = parseKind(rawCallouts[k], v);
  for (const [k, v] of Object.entries(rawCallouts)) {
    const key = normalizeCalloutKind(k);
    if (!callouts[key]) callouts[key] = parseKind(v, { ...d.callouts.nota!, label: key.toUpperCase() });
  }
  const order = Array.isArray(root.calloutOrder)
    ? (root.calloutOrder as unknown[]).filter((k): k is string => typeof k === 'string' && !!callouts[k])
    : [];
  for (const k of Object.keys(callouts)) if (!order.includes(k)) order.push(k);
  const t = obj(root.table);
  const f = obj(root.figures);
  const pt = obj(root.parts);
  const hd = obj(root.headings);
  return {
    callouts,
    calloutOrder: order,
    table: {
      headerBackground: hex(t.headerBackground, d.table.headerBackground),
      headerColor: hex(t.headerColor, d.table.headerColor),
      stripe: hexOrNull(t.stripe, d.table.stripe),
      rule: hex(t.rule, d.table.rule),
    },
    parts: {
      background: hex(pt.background, d.parts.background),
      accent: hex(pt.accent, d.parts.accent),
      labelColor: hex(pt.labelColor, d.parts.labelColor),
      titleColor: hex(pt.titleColor, d.parts.titleColor),
      subtitleColor: hex(pt.subtitleColor, d.parts.subtitleColor),
      rule: hex(pt.rule, d.parts.rule),
      listText: hex(pt.listText, d.parts.listText),
    },
    headings: {
      chapterStyle: hd.chapterStyle === 'split' ? 'split' : 'plain',
      labelColor: hex(hd.labelColor, d.headings.labelColor),
      ruleColor: hex(hd.ruleColor, d.headings.ruleColor),
      rule: hd.rule !== false,
    },
    figures: {
      numbering: f.numbering === 'book' || f.numbering === 'chapter' || f.numbering === 'none' ? f.numbering : d.figures.numbering,
      label: typeof f.label === 'string' && f.label.trim() ? f.label.trim().slice(0, 30) : d.figures.label,
      captionStyle: f.captionStyle === 'bar' ? 'bar' : f.captionStyle === 'centered' ? 'centered' : d.figures.captionStyle,
      accent: hex(f.accent, d.figures.accent),
    },
  };
}

export function serializeComponentsConfig(c: ComponentsConfig): string {
  return JSON.stringify(c);
}

/** Aspecto de un tipo de caja (los desconocidos usan «nota» con su nombre). */
export function calloutStyleFor(config: ComponentsConfig, kind: string): CalloutKindStyle {
  const key = normalizeCalloutKind(kind);
  return config.callouts[key] ?? { ...(config.callouts.nota ?? DEFAULT_CALLOUTS.nota!), label: key.toUpperCase() };
}

export function calloutStyleLabel(s: CalloutStyle): string {
  switch (s) {
    case 'bar': return 'Filete a la izquierda';
    case 'box': return 'Recuadro con filete';
    case 'top': return 'Filete arriba';
    case 'inverted': return 'Fondo oscuro';
  }
}
