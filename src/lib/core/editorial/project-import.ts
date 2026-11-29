/**
 * project-import.ts — convierte un proyecto leído por el main (ProjectBundle, de
 * project-manifest.ts) en borradores de secciones y bloques.
 *
 * TypeScript puro: project-import.service.ts crea el libro, aplica la plantilla,
 * importa fuentes, diagramas y portada, y luego guarda estos borradores.
 */

import type { SectionType } from '$lib/core/domain/section';
import type { BlockStyleVariant, BlockType } from '$lib/core/domain/block';
import type { ProjectBundle, ProjectEntry } from './project-manifest';
import {
  parseMarkdownBookToSectionDrafts,
  type MarkdownBookSectionDraft,
} from './markdown-book-import';
import { parseMarkdownToBlockDrafts, type MarkdownBlockDraft } from './markdown-to-blocks';
import { mergeSectionStructure, parseSectionStructure } from './section-structure';
import { mergeSectionDecoration } from './page-decoration';
import { mergeAnchorIntoMetadata } from './block-placement';
import { EMPTY_IMAGE_BLOCK_CONTENT, serializeImageBlockContent } from './image-block-content';
import { parseCalloutContent } from './callout-html';
import { normalizeCalloutKind } from './components-config';

export interface ProjectBlockDraft {
  blockType: BlockType;
  contentText: string;
  contentJson?: string | null;
  metadataJson?: string | null;
  styleVariant?: BlockStyleVariant;
}

export interface ProjectSectionDraft {
  sectionType: SectionType;
  title: string;
  settingsJson: string | null;
  blocks: ProjectBlockDraft[];
}

export interface ProjectAssetIds {
  /** Archivo del diagrama (como en diagramas.json) → id del asset importado. */
  diagrams: Record<string, string>;
  coverAssetId: string | null;
}

export interface ProjectBuildOptions {
  /** Quitar «Figura 9.1 — » del pie (la plantilla numera las figuras sola). */
  stripFigureNumbers: boolean;
  /** Tipos de caja que el libro conoce (los demás se avisan). */
  knownCalloutKinds: string[];
  /** Aviso a partir de esta longitud de renglón de código. */
  longCodeLine?: number;
  /** contentJson de las Etiquetas «::: nivel» (colores de la plantilla). */
  badgeContentJson?: string;
}

export interface ProjectBuildStats {
  sections: number;
  blocks: number;
  byType: Partial<Record<BlockType, number>>;
  diagramsPlaced: number;
}

export interface ProjectBuildResult {
  sections: ProjectSectionDraft[];
  warnings: string[];
  stats: ProjectBuildStats;
}

const FIGURE_PREFIX = /^\s*(?:figura|fig\.|figure|ilustraci[oó]n)\s+[0-9]+(?:[.\-][0-9]+)*\s*[—–:\-]\s*/i;

/** «Figura 9.1 — Buscar una fecha…» → «Buscar una fecha…». */
export function stripFigureNumber(caption: string): string {
  return caption.replace(FIGURE_PREFIX, '').trim();
}

function fileStem(path: string): string {
  const base = path.split('/').pop() ?? path;
  return base.replace(/\.[^.]+$/, '').replace(/^\d+[-_.\s]*/, '').replace(/[-_]+/g, ' ').trim() || base;
}

function toProjectBlock(d: MarkdownBlockDraft): ProjectBlockDraft {
  return {
    blockType: d.blockType,
    contentText: d.contentText,
    contentJson: d.contentJson ?? null,
    metadataJson: d.metadataJson ?? null,
  };
}

const LIGHT_TEXT = mergeSectionDecoration(null, { background: 'inherit', textTone: 'light' });

export function buildProjectSections(
  bundle: ProjectBundle,
  assets: ProjectAssetIds,
  opts: ProjectBuildOptions,
): ProjectBuildResult {
  const { manifest } = bundle;
  const warnings: string[] = [];
  const sections: ProjectSectionDraft[] = [];
  const known = new Set(opts.knownCalloutKinds.map(normalizeCalloutKind));
  const unknownKinds = new Map<string, number>();
  const longLine = opts.longCodeLine ?? 90;
  let longLines = 0;
  let longExample = '';
  let diagramsPlaced = 0;
  const missingDiagrams: string[] = [];

  const textOf = (files: string[]) => files.map(f => bundle.texts[f] ?? '').join('\n\n');

  const resolveDiagram = (hint: string): ProjectBlockDraft | null => {
    const h = hint.toLowerCase();
    const d = bundle.diagrams.find(x => h.includes(x.match.toLowerCase()));
    const assetId = d ? assets.diagrams[d.file] : undefined;
    if (!d || !assetId) {
      missingDiagrams.push(hint.length > 70 ? `${hint.slice(0, 70)}…` : hint);
      return null;
    }
    const caption = opts.stripFigureNumbers ? stripFigureNumber(d.caption) : d.caption;
    diagramsPlaced++;
    return {
      blockType: 'IMAGE',
      contentText: caption,
      contentJson: serializeImageBlockContent({ ...EMPTY_IMAGE_BLOCK_CONTENT, assetId, caption, altText: caption, widthPercent: 100 }),
    };
  };

  /** Revisa y completa los bloques de una sección (diagramas, avisos). */
  const finishBlocks = (drafts: MarkdownBlockDraft[], where: string): ProjectBlockDraft[] => {
    const out: ProjectBlockDraft[] = [];
    for (const d of drafts) {
      if (d.diagramHint !== undefined) {
        const img = resolveDiagram(d.diagramHint);
        if (img) out.push(img);
        continue;
      }
      if (d.blockType === 'CALLOUT') {
        const kind = normalizeCalloutKind(parseCalloutContent(d.contentJson ?? null).kind);
        if (!known.has(kind)) unknownKinds.set(kind, (unknownKinds.get(kind) ?? 0) + 1);
      }
      if (d.blockType === 'CODE') {
        for (const ln of d.contentText.split('\n')) {
          if (ln.length > longLine) {
            longLines++;
            if (!longExample) longExample = `${where}: «${ln.slice(0, 50)}…» (${ln.length} caracteres)`;
          }
        }
      }
      if (d.blockType === 'BADGE' && opts.badgeContentJson) {
        out.push({ ...toProjectBlock(d), contentJson: opts.badgeContentJson });
        continue;
      }
      out.push(toProjectBlock(d));
    }
    return out;
  };

  const pushMarkdownSections = (drafts: MarkdownBookSectionDraft[], entry: Extract<ProjectEntry, { kind: 'files' }>) => {
    for (const d of drafts) {
      const type = entry.sectionType ?? d.sectionType;
      let settings = d.settingsJson ?? null;
      if (entry.label || entry.h2StartsPage || !entry.tocHeadings) {
        const cur = parseSectionStructure(settings);
        settings = mergeSectionStructure(settings, {
          ...cur,
          label: entry.label || cur.label,
          h2StartsPage: entry.h2StartsPage || cur.h2StartsPage,
          tocHeadings: entry.tocHeadings && cur.tocHeadings,
        });
      }
      sections.push({ sectionType: type, title: d.title, settingsJson: settings, blocks: finishBlocks(d.blockDrafts, d.title) });
    }
  };

  manifest.entries.forEach((entry, i) => {
    const files = bundle.entryFiles[i] ?? [];
    switch (entry.kind) {
      case 'cover': {
        const blocks: ProjectBlockDraft[] = [];
        if (assets.coverAssetId) {
          blocks.push({
            blockType: 'IMAGE', contentText: '',
            contentJson: serializeImageBlockContent({ ...EMPTY_IMAGE_BLOCK_CONTENT, assetId: assets.coverAssetId, altText: manifest.title }),
          });
        }
        if (manifest.cover.antetitulo) blocks.push({ blockType: 'HEADING_4', contentText: manifest.cover.antetitulo });
        blocks.push({ blockType: 'HEADING_1', contentText: manifest.title });
        if (manifest.subtitle) blocks.push({ blockType: 'HEADING_3', contentText: manifest.subtitle });
        if (manifest.motto) blocks.push({ blockType: 'PARAGRAPH', contentText: `*${manifest.motto}*` });
        const bottom = mergeAnchorIntoMetadata(null, 'bottom');
        if (manifest.author) blocks.push({ blockType: 'HEADING_3', contentText: manifest.author, metadataJson: bottom });
        if (manifest.cover.edicion) blocks.push({ blockType: 'PARAGRAPH', contentText: manifest.cover.edicion, metadataJson: bottom });
        sections.push({ sectionType: 'COVER', title: 'Portada', settingsJson: assets.coverAssetId ? LIGHT_TEXT : null, blocks });
        break;
      }
      case 'toc':
        sections.push({ sectionType: 'TOC', title: 'Índice', settingsJson: null, blocks: [] });
        break;
      case 'legal': {
        if (files.length === 0) { warnings.push('La página legal no tiene archivo.'); break; }
        const bottom = mergeAnchorIntoMetadata(null, 'bottom');
        const drafts = parseMarkdownToBlockDrafts(textOf(files)).filter(d => d.blockType !== 'HEADING_1');
        sections.push({
          // «Contenido al pie» en la sección: ningún bloque (listas incluidas) se escapa
          // del anclaje. Los bloques conservan también su propio anclaje.
          sectionType: 'RIGHTS', title: 'Legal',
          settingsJson: mergeSectionStructure(null, { label: '', subtitle: '', h2StartsPage: false, tocHeadings: true, contentAtBottom: true }),
          blocks: finishBlocks(drafts, 'Legal').map(b => ({ ...b, styleVariant: 'rights' as BlockStyleVariant, metadataJson: bottom })),
        });
        break;
      }
      case 'part': {
        const isNumbered = /^(parte|part)\b/i.test(entry.label);
        sections.push({
          sectionType: 'PART',
          title: isNumbered ? `${entry.label} — ${entry.title}` : entry.title,
          settingsJson: mergeSectionStructure(null, {
            label: isNumbered ? '' : entry.label, subtitle: entry.subtitle, h2StartsPage: false, tocHeadings: true,
          }),
          blocks: [],
        });
        break;
      }
      case 'files': {
        const missing = entry.files.length > 0 && files.length === 0;
        if (missing) { warnings.push(`Ningún archivo coincide con ${entry.files.join(', ')}.`); break; }
        let md = textOf(files);
        if (entry.title) md = `# ${entry.title}\n\n${entry.intro ? `${entry.intro}\n\n` : ''}${md}`;
        const drafts = parseMarkdownBookToSectionDrafts(md, { titleBlocks: true, keepDiagramHints: true });
        if (drafts.length === 0) {
          // Archivo sin «#»: una sección con el nombre del archivo.
          const title = fileStem(files[0] ?? 'Sección');
          pushMarkdownSections([{
            title, sectionType: entry.sectionType ?? 'CHAPTER', bodyMarkdown: md,
            blockDrafts: [{ blockType: 'HEADING_1', contentText: title }, ...parseMarkdownToBlockDrafts(md, { keepDiagramHints: true })],
          }], entry);
          warnings.push(`${files[0]}: sin título «#»; la sección se llama «${title}».`);
        } else {
          pushMarkdownSections(drafts, entry);
        }
        break;
      }
    }
  });

  for (const m of missingDiagrams) warnings.push(`Diagrama sin imagen en diagramas.json: «${m}».`);
  for (const [k, n] of unknownKinds) warnings.push(`Tipo de caja «${k}» (${n}) sin estilo propio: se verá como «nota». Puedes darle estilo en Maqueta → Cajas.`);
  if (longLines) warnings.push(`${longLines} renglones de código pasan de ${longLine} caracteres (se parten con sangría francesa). Ejemplo: ${longExample}`);

  const byType: Partial<Record<BlockType, number>> = {};
  let blocks = 0;
  for (const s of sections) for (const b of s.blocks) { byType[b.blockType] = (byType[b.blockType] ?? 0) + 1; blocks++; }
  return { sections, warnings, stats: { sections: sections.length, blocks, byType, diagramsPlaced } };
}
