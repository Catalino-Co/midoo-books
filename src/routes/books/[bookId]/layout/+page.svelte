<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { listSections, sectionTypeLabel } from '$lib/services/content.service';
  import {
    getLayoutSettings,
    updateLayoutSettings,
    FRONTMATTER_NUMBERING_STYLE_OPTIONS,
    frontmatterNumberingStyleLabel,
    parseHiddenPageNumberSectionTypes,
    parseLayoutTocConfig,
    serializeLayoutTocConfig,
  } from '$lib/services/layout.service';
  import type { DocumentSection, SectionType, FrontmatterNumberingStyle, PageSizePresetId, PageUnit } from '$lib/core/domain/index';
  import { DEFAULT_HIDE_PAGE_NUMBER_SECTION_TYPES } from '$lib/core/domain/index';
  import { PAGE_SIZE_PRESETS, getPageSizePresetDefinition } from '$lib/core/editorial/page-size-presets';
  import {
    FOLIO_STYLES,
    FURNITURE_POSITIONS,
    HEADER_CONTENTS,
    folioStyleLabel,
    headerContentLabel,
    parseFooterConfig,
    parseHeaderConfig,
    positionLabel,
    serializeFooterConfig,
    serializeHeaderConfig,
    type FolioStyle,
    type FurniturePosition,
    type HeaderContent,
    FOOTER_ORNAMENTS,
    footerOrnamentLabel,
    type FooterOrnament,
  } from '$lib/core/editorial/page-furniture';
  import { separatorOrnamentSvg } from '$lib/core/editorial/separator-content';
  import {
    PAGE_BACKGROUND_KINDS,
    DEFAULT_PAGE_BACKGROUND,
    pageBackgroundKindLabel,
    parsePageBackground,
    serializePageBackground,
    type PageBackgroundKind,
  } from '$lib/core/editorial/page-decoration';
  import { DEFAULT_CODE_CONFIG, parseCodeConfig, serializeCodeConfig, type CodeTheme } from '$lib/core/editorial/code-content';
  import {
    CALLOUT_STYLES,
    calloutStyleLabel,
    parseComponentsConfig,
    serializeComponentsConfig,
    type ComponentsConfig,
  } from '$lib/core/editorial/components-config';
  import { listAssets, assetDisplayUrl } from '$lib/services/assets.service';
  import { DEFAULT_TYPOGRAPHY_CONFIG, parseTypographyConfig, serializeTypographyConfig } from '$lib/core/editorial/typography-config';
  import { BOOK_TEMPLATES, type BookTemplateId } from '$lib/core/editorial/book-templates';
  import { applyTemplateDesign } from '$lib/services/book-templates.service';
  import type { Asset } from '$lib/core/domain/asset';

  let bookId = $derived($page.params.bookId);

  let loading = $state(true);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let saveOk = $state(false);

  let sections = $state<DocumentSection[]>([]);

  let showPageNumbers = $state(true);
  let frontmatterStyle = $state<FrontmatterNumberingStyle>('roman-lower');
  let pageNumberStart = $state(1);
  let bodyStartsAtSectionId = $state('__auto__');
  let showFooter = $state(true);
  let showHeader = $state(false);
  let folioStyle = $state<FolioStyle>('plain');
  let folioPosition = $state<FurniturePosition>('center');
  let headerContent = $state<HeaderContent>('section');
  let headerPosition = $state<FurniturePosition>('center');
  let headerUppercase = $state(true);
  let footerOrnament = $state<FooterOrnament>('none');
  let bgKind = $state<PageBackgroundKind>('none');
  let bgColor = $state(DEFAULT_PAGE_BACKGROUND.color);
  let bgAssetId = $state('');
  let bgOpacity = $state(1);
  let bgSkipFullPage = $state(true);
  // Bloques de código (code-content.ts)
  let codeTheme = $state<CodeTheme>(DEFAULT_CODE_CONFIG.theme);
  let codeAccent = $state(DEFAULT_CODE_CONFIG.accent);
  let codeFitColumns = $state(DEFAULT_CODE_CONFIG.fitColumns);
  let codeMinFontPt = $state(DEFAULT_CODE_CONFIG.minFontPt);
  let codeKeepLines = $state(DEFAULT_CODE_CONFIG.keepTogetherLines);
  let codeHighlight = $state(DEFAULT_CODE_CONFIG.highlight);
  // Cajas, tablas y figuras (components-config.ts)
  let components = $state<ComponentsConfig>(parseComponentsConfig(null));
  let tableStriped = $state(true);
  let imageAssets = $state<Asset[]>([]);
  let designTemplate = $state<BookTemplateId>('illustrated-novel');
  let designFormat = $state('');
  let designFormats = $derived(BOOK_TEMPLATES.find(t => t.id === designTemplate)?.formats ?? []);
  let confirmDesign = $state(false);
  let applyingDesign = $state(false);

  async function applyDesign() {
    if (!confirmDesign) { confirmDesign = true; return; }
    applyingDesign = true;
    error = null;
    try {
      await applyTemplateDesign(bookId, designTemplate, { format: designFormat || designFormats[0]?.id });
      confirmDesign = false;
      await loadData();
      saveOk = true;
      setTimeout(() => { saveOk = false; }, 2200);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      applyingDesign = false;
    }
  }
  let hyphenate = $state(false);
  // Sangría de primera línea y arranque de capítulo (typography-config.ts)
  let firstLineIndent = $state(0);
  let indentFirstParagraph = $state(false);
  let chapterSmallCaps = $state(false);
  let smallCapsWords = $state(DEFAULT_TYPOGRAPHY_CONFIG.smallCapsWords);
  let hiddenTypes = $state<SectionType[]>([...DEFAULT_HIDE_PAGE_NUMBER_SECTION_TYPES]);
  let tocShowTitle = $state(true);
  let tocTitleText = $state('Índice');
  let tocShowDotLeaders = $state(true);
  let tocHeadings = $state<'none' | 'marked' | 'all'>('marked');
  let tocLabelColumn = $state(false);
  let headerHideFirst = $state(false);

  let pageSizePreset = $state<PageSizePresetId>('A5');
  let pageUnit = $state<PageUnit>('mm');
  let pageWidth = $state(148);
  let pageHeight = $state(210);
  let marginTop = $state(20);
  let marginBottom = $state(22);
  let marginInside = $state(22);
  let marginOutside = $state(18);
  let facingPages = $state(true);
  let bleedMm = $state(0);
  let safeAreaInsetMm = $state(0);

  const hideTypeOptions: SectionType[] = ['COVER', 'BACK_COVER', 'RIGHTS', 'DEDICATION', 'TOC'];

  onMount(async () => {
    await loadData();
  });

  async function loadData() {
    loading = true;
    error = null;
    try {
      const [layout, bookSections, assets] = await Promise.all([
        getLayoutSettings(bookId),
        listSections(bookId),
        listAssets(bookId).catch(() => [] as Asset[]),
      ]);
      imageAssets = assets.filter(a => a.assetType !== 'font' && (a.mimeType ?? '').startsWith('image/'));
      const bg = parsePageBackground(layout.pageBackgroundJson);
      bgKind = bg.kind;
      bgColor = bg.color;
      bgAssetId = bg.assetId ?? '';
      bgOpacity = bg.opacity;
      bgSkipFullPage = bg.skipFullPage;
      const cc = parseCodeConfig(layout.codeConfigJson);
      codeTheme = cc.theme;
      codeAccent = cc.accent;
      codeFitColumns = cc.fitColumns;
      codeMinFontPt = cc.minFontPt;
      codeKeepLines = cc.keepTogetherLines;
      codeHighlight = cc.highlight;
      components = parseComponentsConfig(layout.componentsConfigJson);
      tableStriped = components.table.stripe !== null;
      sections = [...bookSections].sort((a, b) => a.orderIndex - b.orderIndex);
      showPageNumbers = layout.showPageNumbers;
      frontmatterStyle = layout.frontmatterNumberingStyle;
      pageNumberStart = layout.pageNumberStart;
      bodyStartsAtSectionId = layout.bodyStartsAtSectionId ?? '__auto__';
      showFooter = layout.showFooter;
      showHeader = layout.showHeader;
      const footerCfg = parseFooterConfig(layout.footerConfigJson);
      folioStyle = footerCfg.folioStyle;
      folioPosition = footerCfg.position;
      footerOrnament = footerCfg.ornament;
      const headerCfg = parseHeaderConfig(layout.headerConfigJson);
      headerContent = headerCfg.content;
      headerPosition = headerCfg.position;
      headerUppercase = headerCfg.uppercase;
      headerHideFirst = headerCfg.hideOnFirstPage;
      hyphenate = layout.hyphenate;
      firstLineIndent = layout.firstLineIndent;
      const typo = parseTypographyConfig(layout.typographyConfigJson);
      indentFirstParagraph = typo.indentFirstParagraph;
      chapterSmallCaps = typo.chapterOpening === 'small-caps';
      smallCapsWords = typo.smallCapsWords;
      hiddenTypes = parseHiddenPageNumberSectionTypes(layout.hideNumberOnSectionTypes) as SectionType[];
      const tocConfig = parseLayoutTocConfig(layout.tocConfigJson);
      tocShowTitle = tocConfig.showTitle;
      tocTitleText = tocConfig.titleText;
      tocShowDotLeaders = tocConfig.showDotLeaders;
      tocHeadings = tocConfig.headings;
      tocLabelColumn = tocConfig.labelColumn;
      pageSizePreset = layout.pageSizePreset;
      pageUnit = layout.pageUnit;
      pageWidth = layout.pageWidth;
      pageHeight = layout.pageHeight;
      marginTop = layout.marginTop;
      marginBottom = layout.marginBottom;
      marginInside = layout.marginInside;
      marginOutside = layout.marginOutside;
      facingPages = layout.facingPages;
      bleedMm = layout.bleedMm ?? 0;
      safeAreaInsetMm = layout.safeAreaInsetMm ?? 0;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  function toggleHiddenType(type: SectionType, checked: boolean) {
    hiddenTypes = checked
      ? [...new Set([...hiddenTypes, type])]
      : hiddenTypes.filter(value => value !== type);
  }

  function applyPreset(id: Exclude<PageSizePresetId, 'CUSTOM'>): void {
    const def = getPageSizePresetDefinition(id);
    pageWidth = def.widthMm;
    pageHeight = def.heightMm;
    pageUnit = 'mm';
    pageSizePreset = id;
  }

  function markCustomIfDimensionsEdited(): void {
    if (pageSizePreset === 'CUSTOM') return;
    const def = PAGE_SIZE_PRESETS.find(p => p.id === pageSizePreset);
    if (!def) return;
    if (
      Math.abs(pageWidth - def.widthMm) > 0.01
      || Math.abs(pageHeight - def.heightMm) > 0.01
      || pageUnit !== 'mm'
    ) {
      pageSizePreset = 'CUSTOM';
    }
  }

  async function saveSettings() {
    saving = true;
    error = null;
    saveOk = false;
    try {
      await updateLayoutSettings(bookId, {
        pageSizePreset,
        pageUnit,
        pageWidth: Math.max(1, pageWidth),
        pageHeight: Math.max(1, pageHeight),
        marginTop: Math.max(0, marginTop),
        marginBottom: Math.max(0, marginBottom),
        marginInside: Math.max(0, marginInside),
        marginOutside: Math.max(0, marginOutside),
        facingPages,
        bleedMm: Math.max(0, bleedMm),
        safeAreaInsetMm: Math.max(0, safeAreaInsetMm),
        showPageNumbers,
        frontmatterNumberingStyle: frontmatterStyle,
        pageNumberStart: Math.max(1, Math.floor(pageNumberStart || 1)),
        bodyNumberingStyle: 'arabic',
        bodyStartsAtSectionId: bodyStartsAtSectionId === '__auto__' ? null : bodyStartsAtSectionId,
        hideNumberOnSectionTypes: JSON.stringify(hiddenTypes),
        showFooter,
        showHeader,
        footerConfigJson: serializeFooterConfig({ folioStyle, position: folioPosition, ornament: footerOrnament }),
        pageBackgroundJson: serializePageBackground({
          kind: bgKind,
          color: bgColor,
          assetId: bgAssetId || null,
          opacity: Math.min(1, Math.max(0.05, Number(bgOpacity) || 1)),
          skipFullPage: bgSkipFullPage,
        }),
        headerConfigJson: serializeHeaderConfig({ content: headerContent, position: headerPosition, uppercase: headerUppercase, hideOnFirstPage: headerHideFirst }),
        componentsConfigJson: serializeComponentsConfig(parseComponentsConfig(JSON.stringify({
          ...$state.snapshot(components),
          table: { ...$state.snapshot(components.table), stripe: tableStriped ? (components.table.stripe ?? '#F6F8FA') : null },
        }))),
        codeConfigJson: serializeCodeConfig(parseCodeConfig(JSON.stringify({
          theme: codeTheme,
          accent: codeAccent,
          fitColumns: Number(codeFitColumns),
          minFontPt: Number(codeMinFontPt),
          keepTogetherLines: Number(codeKeepLines),
          highlight: codeHighlight,
        }))),
        hyphenate,
        firstLineIndent: Math.min(30, Math.max(0, Number(firstLineIndent) || 0)),
        typographyConfigJson: serializeTypographyConfig(parseTypographyConfig(JSON.stringify({
          indentFirstParagraph,
          chapterOpening: chapterSmallCaps ? 'small-caps' : 'none',
          smallCapsWords: Number(smallCapsWords),
        }))),
        tocConfigJson: serializeLayoutTocConfig({
          showTitle: tocShowTitle,
          titleText: tocTitleText.trim() || 'Índice',
          showDotLeaders: tocShowDotLeaders,
          headings: tocHeadings,
          labelColumn: tocLabelColumn,
        }),
      });
      saveOk = true;
      setTimeout(() => {
        saveOk = false;
      }, 2200);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      saving = false;
    }
  }

  let chapterCandidates = $derived(
    sections.filter(section => section.sectionType === 'CHAPTER' || section.sectionType === 'PROLOGUE' || section.sectionType === 'AUTHOR_NOTE')
  );
</script>

<svelte:head>
  <title>Maqueta — MIDOO BOOKS</title>
</svelte:head>

<div class="layout-page">
  <header class="page-head">
    <div>
      <h1 class="page-title">Maqueta y documento</h1>
      <p class="page-lead">
        Formato físico de la página (trim size, márgenes, doble cara) y ajustes de numeración / cabecera para la vista previa paginada.
      </p>
    </div>
    <a class="preview-link" href="/books/{bookId}/preview">Abrir preview</a>
  </header>

  {#if loading}
    <div class="state-box">Cargando ajustes editoriales…</div>
  {:else}
    <div class="layout-grid">
      <section class="panel panel--wide">
        <h2 class="panel-title">Formato del documento</h2>
        <p class="panel-lead">
          Tamaño de hoja, márgenes y doble cara. Los cambios se reflejan al guardar y recargar la vista previa paginada.
        </p>

        <div class="field">
          <label for="page-preset">Tamaño de página</label>
          <select
            id="page-preset"
            class="input"
            value={pageSizePreset}
            onchange={(e) => {
              const v = (e.currentTarget as HTMLSelectElement).value as PageSizePresetId;
              pageSizePreset = v;
              if (v !== 'CUSTOM') applyPreset(v as Exclude<PageSizePresetId, 'CUSTOM'>);
            }}
          >
            {#each PAGE_SIZE_PRESETS as p}
              <option value={p.id}>{p.label}</option>
            {/each}
            <option value="CUSTOM">Personalizado (ancho / alto manual)</option>
          </select>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="page-w">Ancho</label>
            <input
              id="page-w"
              class="input"
              type="number"
              min="1"
              step="0.1"
              bind:value={pageWidth}
              oninput={() => markCustomIfDimensionsEdited()}
            />
          </div>
          <div class="field field--grow">
            <label for="page-h">Alto</label>
            <input
              id="page-h"
              class="input"
              type="number"
              min="1"
              step="0.1"
              bind:value={pageHeight}
              oninput={() => markCustomIfDimensionsEdited()}
            />
          </div>
          <div class="field field--narrow">
            <label for="page-unit">Unidad</label>
            <select
              id="page-unit"
              class="input"
              bind:value={pageUnit}
              onchange={() => markCustomIfDimensionsEdited()}
            >
              <option value="mm">mm</option>
              <option value="in">in</option>
              <option value="pt">pt</option>
              <option value="px">px</option>
            </select>
          </div>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="m-top">Margen superior</label>
            <input id="m-top" class="input" type="number" min="0" step="0.5" bind:value={marginTop} />
          </div>
          <div class="field field--grow">
            <label for="m-bottom">Margen inferior</label>
            <input id="m-bottom" class="input" type="number" min="0" step="0.5" bind:value={marginBottom} />
          </div>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="m-in">Margen interior (lomo)</label>
            <input id="m-in" class="input" type="number" min="0" step="0.5" bind:value={marginInside} />
          </div>
          <div class="field field--grow">
            <label for="m-out">Margen exterior (corte)</label>
            <input id="m-out" class="input" type="number" min="0" step="0.5" bind:value={marginOutside} />
          </div>
        </div>

        <label class="toggle-row">
          <span>
            <strong>Páginas enfrentadas (interior / exterior)</strong>
            <small>Activa márgenes espejo por verso y recto en preview y motor.</small>
          </span>
          <input type="checkbox" bind:checked={facingPages} />
        </label>

        <div class="field-row">
          <div class="field field--grow">
            <label for="bleed">Sangrado (mm, opcional)</label>
            <input id="bleed" class="input" type="number" min="0" step="0.5" bind:value={bleedMm} />
          </div>
          <div class="field field--grow">
            <label for="safe">Zona segura extra (mm)</label>
            <input id="safe" class="input" type="number" min="0" step="0.5" bind:value={safeAreaInsetMm} />
          </div>
        </div>
        <p class="field-help">
          Sangrado: en el PDF de impresión la hoja crece este valor por el corte exterior, arriba y abajo, y las imágenes a sangre lo cubren (KDP pide 3,2 mm). La zona segura solo es una guía de la vista previa (botón «Guías»).
        </p>
      </section>

      <section class="panel">
        <h2 class="panel-title">Numeración</h2>

        <label class="toggle-row">
          <span>
            <strong>Mostrar numeración editorial</strong>
            <small>Activa el cálculo y el render del folio visible.</small>
          </span>
          <input type="checkbox" bind:checked={showPageNumbers} />
        </label>

        <div class="field">
          <label for="frontmatter-style">Preliminares</label>
          <select id="frontmatter-style" class="input" bind:value={frontmatterStyle}>
            {#each FRONTMATTER_NUMBERING_STYLE_OPTIONS as option}
              <option value={option}>{frontmatterNumberingStyleLabel(option)}</option>
            {/each}
          </select>
        </div>

        <div class="field">
          <label for="page-number-start">Número inicial del cuerpo</label>
          <input
            id="page-number-start"
            class="input"
            type="number"
            min="1"
            step="1"
            bind:value={pageNumberStart}
          />
        </div>

        <div class="field">
          <label for="body-start">Inicio del cuerpo principal</label>
          <select id="body-start" class="input" bind:value={bodyStartsAtSectionId}>
            <option value="__auto__">Detectar primer capítulo automáticamente</option>
            {#each chapterCandidates as section (section.id)}
              <option value={section.id}>
                {section.title || sectionTypeLabel(section.sectionType)}
              </option>
            {/each}
          </select>
          <p class="field-help">
            Desde esta sección empieza la numeración arábiga del cuerpo.
          </p>
        </div>
      </section>

      <section class="panel">
        <h2 class="panel-title">Cabecera y pie</h2>

        <label class="toggle-row">
          <span>
            <strong>Mostrar pie de página</strong>
            <small>Folio y ornamento en el margen inferior; no restan espacio al texto. El número solo aparece si la numeración editorial está activa.</small>
          </span>
          <input type="checkbox" bind:checked={showFooter} />
        </label>

        {#if showFooter}
          <div class="field">
            <label for="footer-orn">Ornamento del pie</label>
            <div class="orn-row">
              <select id="footer-orn" class="input" bind:value={footerOrnament}>
                {#each FOOTER_ORNAMENTS as o}
                  <option value={o}>{footerOrnamentLabel(o)}</option>
                {/each}
              </select>
              {#if footerOrnament !== 'none'}
                <span class="orn-preview" aria-hidden="true">{@html separatorOrnamentSvg(footerOrnament)}</span>
              {/if}
            </div>
            <p class="field-help">Se repite centrado al pie de cada página de texto (no en portada, aperturas ni imágenes a sangre). Deja al menos 18 mm de margen inferior.</p>
          </div>
          <div class="field">
            <label for="folio-style">Estilo del folio</label>
            <select id="folio-style" class="input" bind:value={folioStyle}>
              {#each FOLIO_STYLES as st}
                <option value={st}>{folioStyleLabel(st)}</option>
              {/each}
            </select>
          </div>
          <div class="field">
            <label for="folio-pos">Posición del folio</label>
            <select id="folio-pos" class="input" bind:value={folioPosition}>
              {#each FURNITURE_POSITIONS as p}
                <option value={p}>{positionLabel(p)}</option>
              {/each}
            </select>
          </div>
        {/if}

        <label class="toggle-row">
          <span>
            <strong>Mostrar cabecera (titulillo)</strong>
            <small>Texto pequeño en el margen superior. No aparece en aperturas ni páginas a sangre.</small>
          </span>
          <input type="checkbox" bind:checked={showHeader} />
        </label>

        {#if showHeader}
          <div class="field">
            <label for="header-content">Contenido de la cabecera</label>
            <select id="header-content" class="input" bind:value={headerContent}>
              {#each HEADER_CONTENTS as c}
                <option value={c}>{headerContentLabel(c)}</option>
              {/each}
            </select>
          </div>
          <div class="field">
            <label for="header-pos">Posición de la cabecera</label>
            <select id="header-pos" class="input" bind:value={headerPosition}>
              {#each FURNITURE_POSITIONS as p}
                <option value={p}>{positionLabel(p)}</option>
              {/each}
            </select>
          </div>
          <label class="toggle-row">
            <span>
              <strong>Cabecera en mayúsculas espaciadas</strong>
              <small>Estilo clásico de titulillo.</small>
            </span>
            <input type="checkbox" bind:checked={headerUppercase} />
          </label>
          <label class="toggle-row">
            <span>
              <strong>Sin cabecera en la primera página de cada sección</strong>
              <small>La página donde abre el capítulo queda limpia.</small>
            </span>
            <input type="checkbox" bind:checked={headerHideFirst} />
          </label>
        {/if}
      </section>

      <section class="panel">
        <h2 class="panel-title">Fondo de página</h2>
        <div class="field">
          <label for="bg-kind">Fondo</label>
          <select id="bg-kind" class="input" bind:value={bgKind}>
            {#each PAGE_BACKGROUND_KINDS as k}
              <option value={k}>{pageBackgroundKindLabel(k)}</option>
            {/each}
          </select>
        </div>
        {#if bgKind === 'paper' || bgKind === 'grid'}
          <div class="field">
            <label for="bg-color">Color del papel</label>
            <div class="orn-row">
              <input id="bg-color" class="input input--color" type="color" bind:value={bgColor} />
              <span class="field-help">{bgColor}</span>
            </div>
          </div>
        {/if}
        {#if bgKind === 'image'}
          <div class="field">
            <label for="bg-asset">Imagen del libro</label>
            {#if imageAssets.length === 0}
              <p class="field-help">Este libro aún no tiene imágenes. Súbela en «Recursos» (una textura de papel, acuarela…).</p>
            {:else}
              <select id="bg-asset" class="input" bind:value={bgAssetId}>
                <option value="">— Elegir imagen —</option>
                {#each imageAssets as a (a.id)}
                  <option value={a.id}>{a.originalName}</option>
                {/each}
              </select>
              {#if bgAssetId}
                {@const a = imageAssets.find(x => x.id === bgAssetId)}
                {#if a}<img class="bg-thumb" src={assetDisplayUrl(bookId, a.storagePath)} alt="" />{/if}
              {/if}
            {/if}
          </div>
        {/if}
        {#if bgKind === 'image' || bgKind === 'grid'}
          <div class="field">
            <label for="bg-op">{bgKind === 'grid' ? 'Intensidad de la cuadrícula' : 'Opacidad de la imagen'} ({Math.round(bgOpacity * 100)} %)</label>
            <input id="bg-op" type="range" min="0.05" max="1" step="0.05" bind:value={bgOpacity} />
          </div>
        {/if}
        {#if bgKind !== 'none'}
          <label class="toggle-row">
            <span>
              <strong>Omitir en páginas a sangre</strong>
              <small>No dibuja el fondo bajo aperturas e imágenes a página completa.</small>
            </span>
            <input type="checkbox" bind:checked={bgSkipFullPage} />
          </label>
          <p class="field-help">Va a sangre en el PDF de imprenta. Una sección puede quitarlo desde su inspector (pestaña Sección). No se exporta al EPUB.</p>
        {/if}
      </section>

      <section class="panel">
        <h2 class="panel-title">Código</h2>
        <div class="field">
          <label for="code-theme">Tema</label>
          <select id="code-theme" class="input" bind:value={codeTheme}>
            <option value="dark">Oscuro (fondo azul noche)</option>
            <option value="light">Claro (fondo gris claro)</option>
          </select>
        </div>
        <div class="field">
          <label for="code-accent">Color del filete</label>
          <div class="orn-row">
            <input id="code-accent" class="input input--color" type="color" bind:value={codeAccent} />
            <span class="field-help">{codeAccent}</span>
          </div>
        </div>
        <div class="field">
          <label for="code-cols">Columnas que deben caber</label>
          <input id="code-cols" class="input" type="number" min="0" max="200" step="1" bind:value={codeFitColumns} />
          <p class="field-help">En formatos estrechos (A5, 6×9) la letra del código baja hasta que caben estas columnas, sin pasar del tamaño del estilo «Código» ni bajar del mínimo. 0 = sin ajuste.</p>
        </div>
        <div class="field">
          <label for="code-min">Cuerpo mínimo (pt)</label>
          <input id="code-min" class="input" type="number" min="4" max="14" step="0.1" bind:value={codeMinFontPt} />
        </div>
        <div class="field">
          <label for="code-keep">No partir bloques de hasta (renglones)</label>
          <input id="code-keep" class="input" type="number" min="0" max="200" step="1" bind:value={codeKeepLines} />
          <p class="field-help">Un bloque más corto pasa entero a la página siguiente si no cabe; uno más largo se parte por renglones.</p>
        </div>
        <label class="toggle-row">
          <span>
            <strong>Resaltado de sintaxis</strong>
            <small>Colores para palabras clave, textos y comentarios según el lenguaje de cada bloque.</small>
          </span>
          <input type="checkbox" bind:checked={codeHighlight} />
        </label>
      </section>

      <section class="panel panel--wide">
        <h2 class="panel-title">Cajas, tablas y figuras</h2>
        <p class="field-help">Aspecto de cada tipo de caja (bloque «Caja»). Los tipos que no están en la lista usan el aspecto de «nota» con su nombre.</p>
        <div class="callout-grid">
          {#each components.calloutOrder as k (k)}
            {@const c = components.callouts[k]}
            {#if c}
              <div class="callout-row">
                <span class="callout-swatch" style="background:{c.background};border-left:4px solid {c.border};color:{c.labelColor}">{c.label}</span>
                <input class="input" type="text" aria-label="Etiqueta de {k}" bind:value={c.label} />
                <input class="input input--color" type="color" title="Fondo" bind:value={c.background} />
                <input class="input input--color" type="color" title="Filete" bind:value={c.border} />
                <input class="input input--color" type="color" title="Etiqueta" bind:value={c.labelColor} />
                <select class="input" aria-label="Forma de {k}" bind:value={c.style}>
                  {#each CALLOUT_STYLES as st}<option value={st}>{calloutStyleLabel(st)}</option>{/each}
                </select>
                <code class="callout-key">::: {k}</code>
              </div>
            {/if}
          {/each}
        </div>
        <div class="orn-row" style="gap:16px;flex-wrap:wrap;margin-top:12px">
          <div class="field">
            <label for="tbl-head">Cabecera de tablas</label>
            <div class="orn-row">
              <input id="tbl-head" class="input input--color" type="color" title="Fondo" bind:value={components.table.headerBackground} />
              <input class="input input--color" type="color" title="Texto" bind:value={components.table.headerColor} />
            </div>
          </div>
          <label class="toggle-row" style="min-width:220px">
            <span><strong>Filas en bandas</strong><small>Fondo suave en las filas pares.</small></span>
            <input type="checkbox" bind:checked={tableStriped} />
          </label>
          <div class="field">
            <label for="fig-num">Numerar figuras</label>
            <select id="fig-num" class="input" bind:value={components.figures.numbering}>
              <option value="none">No</option>
              <option value="book">En todo el libro (Figura 1, 2…)</option>
              <option value="chapter">Por capítulo (Figura 9.1, 9.2…)</option>
            </select>
          </div>
          <div class="field">
            <label for="fig-label">Palabra</label>
            <input id="fig-label" class="input" type="text" bind:value={components.figures.label} />
          </div>
          <div class="field">
            <label for="fig-cap">Pie de imagen</label>
            <select id="fig-cap" class="input" bind:value={components.figures.captionStyle}>
              <option value="centered">Centrado, en cursiva</option>
              <option value="bar">A la izquierda, con filete</option>
            </select>
          </div>
          {#if components.figures.captionStyle === 'bar'}
            <div class="field">
              <label for="fig-acc">Filete del pie</label>
              <input id="fig-acc" class="input input--color" type="color" bind:value={components.figures.accent} />
            </div>
          {/if}
          <div class="field">
            <label for="chap-style">Títulos «Capítulo 9 — Nombre»</label>
            <select id="chap-style" class="input" bind:value={components.headings.chapterStyle}>
              <option value="plain">Tal cual</option>
              <option value="split">Partidos: etiqueta pequeña + nombre</option>
            </select>
          </div>
          {#if components.headings.chapterStyle === 'split'}
            <div class="field">
              <label for="chap-label-color">Color de la etiqueta</label>
              <input id="chap-label-color" class="input input--color" type="color" bind:value={components.headings.labelColor} />
            </div>
            <label class="toggle-row">
              <span><strong>Filete bajo el título</strong><small>También en «Sobre el autor» y otros títulos sin etiqueta.</small></span>
              <input type="checkbox" bind:checked={components.headings.rule} />
            </label>
            {#if components.headings.rule}
              <div class="field">
                <label for="chap-rule-color">Color del filete</label>
                <input id="chap-rule-color" class="input input--color" type="color" bind:value={components.headings.ruleColor} />
              </div>
            {/if}
          {/if}
        </div>
      </section>

      <section class="panel">
        <h2 class="panel-title">Tipografía</h2>
        <label class="toggle-row">
          <span>
            <strong>Guionización automática (español)</strong>
            <small>Parte palabras con guion al final de línea según las reglas del español. Reduce los huecos del texto justificado. Afecta a vista previa y PDF.</small>
          </span>
          <input type="checkbox" bind:checked={hyphenate} />
        </label>
        <div class="field-row">
          <div class="field field--grow">
            <label for="first-indent">Sangría de primera línea (mm)</label>
            <input id="first-indent" class="input" type="number" min="0" max="30" step="0.5" bind:value={firstLineIndent} />
          </div>
        </div>
        <p class="field-help">
          0 = sin sangría (separa los párrafos con el espacio del estilo «Párrafo»). En novela se usa sangría de 4–6 mm y sin espacio entre párrafos.
          No se sangra el primer párrafo tras un título, separador, imagen o cita, ni el que continúa desde la página anterior.
        </p>
        <label class="toggle-row">
          <span>
            <strong>Sangrar también el primer párrafo</strong>
            <small>Tras títulos y separadores (costumbre de algunas editoriales en español).</small>
          </span>
          <input type="checkbox" bind:checked={indentFirstParagraph} disabled={!firstLineIndent} />
        </label>
        <label class="toggle-row">
          <span>
            <strong>Versalitas al empezar cada capítulo</strong>
            <small>Las primeras palabras del primer párrafo de capítulos, prólogo y epílogo, como en una novela impresa. También en el EPUB.</small>
          </span>
          <input type="checkbox" bind:checked={chapterSmallCaps} />
        </label>
        {#if chapterSmallCaps}
          <div class="field-row">
            <div class="field field--narrow">
              <label for="sc-words">Palabras en versalitas</label>
              <input id="sc-words" class="input" type="number" min="1" max="12" step="1" bind:value={smallCapsWords} />
            </div>
          </div>
        {/if}
      </section>

      <section class="panel">
        <h2 class="panel-title">Índice automático</h2>

        <label class="toggle-row">
          <span>
            <strong>Mostrar título del índice</strong>
            <small>Se usa cuando una sección `TOC` o un marcador `[[TOC]]` renderizan el índice.</small>
          </span>
          <input type="checkbox" bind:checked={tocShowTitle} />
        </label>

        <div class="field">
          <label for="toc-title">Título visible</label>
          <input
            id="toc-title"
            class="input"
            type="text"
            maxlength="80"
            bind:value={tocTitleText}
          />
        </div>

        <label class="toggle-row">
          <span>
            <strong>Mostrar puntos guía</strong>
            <small>Render ligero en preview entre el título y el número de página.</small>
          </span>
          <input type="checkbox" bind:checked={tocShowDotLeaders} />
        </label>
        <div class="field">
          <label for="toc-headings">Segundo nivel</label>
          <select id="toc-headings" class="input" bind:value={tocHeadings}>
            <option value="none">Solo capítulos y secciones</option>
            <option value="marked">+ Títulos 2 marcados «Incluir en índice»</option>
            <option value="all">+ todos los Títulos 2</option>
          </select>
          <p class="field-help">Una sección puede quedar fuera del segundo nivel (p. ej. el glosario) desde su inspector.</p>
        </div>
        <label class="toggle-row">
          <span>
            <strong>Columna de etiqueta</strong>
            <small>«Capítulo 9» en una columna aparte y las Partes como filas destacadas.</small>
          </span>
          <input type="checkbox" bind:checked={tocLabelColumn} />
        </label>
      </section>

      <section class="panel panel--wide">
        <h2 class="panel-title">Aplicar el diseño de una plantilla</h2>
        <p class="panel-lead">
          Cambia tamaño de página, márgenes, tipografía, estilos, pie y fondo por los de la plantilla. Tu contenido no se toca.
        </p>
        <div class="orn-row">
          <select class="input" bind:value={designTemplate} onchange={() => { confirmDesign = false; designFormat = ''; }}>
            {#each BOOK_TEMPLATES.filter(t => t.id !== 'blank') as t (t.id)}
              <option value={t.id}>{t.label}</option>
            {/each}
          </select>
          {#if designFormats.length}
            <select class="input" bind:value={designFormat} aria-label="Formato" onchange={() => { confirmDesign = false; }}>
              {#each designFormats as f, i (f.id)}<option value={i === 0 ? '' : f.id}>{f.label}</option>{/each}
            </select>
          {/if}
          <button class="btn {confirmDesign ? 'btn--primary' : 'btn--ghost'}" type="button" onclick={() => void applyDesign()} disabled={applyingDesign}>
            {applyingDesign ? 'Aplicando…' : confirmDesign ? 'Sí, sustituir mi diseño' : 'Aplicar diseño'}
          </button>
          {#if confirmDesign && !applyingDesign}
            <button class="btn btn--ghost" type="button" onclick={() => { confirmDesign = false; }}>Cancelar</button>
          {/if}
        </div>
        <p class="field-help">{BOOK_TEMPLATES.find(t => t.id === designTemplate)?.description}</p>
      </section>

      <section class="panel panel--wide">
        <h2 class="panel-title">Ocultar número en tipos especiales</h2>
        <p class="panel-lead">
          Estas páginas siguen participando del flujo editorial, pero el número puede quedar oculto.
        </p>
        <div class="type-grid">
          {#each hideTypeOptions as type}
            <label class="type-chip">
              <input
                type="checkbox"
                checked={hiddenTypes.includes(type)}
                onchange={(event) => toggleHiddenType(type, (event.currentTarget as HTMLInputElement).checked)}
              />
              <span>{sectionTypeLabel(type)}</span>
            </label>
          {/each}
        </div>
      </section>
    </div>

    {#if error}
      <div class="alert alert--error">{error}</div>
    {/if}

    <div class="actions">
      {#if saveOk}
        <span class="save-ok">Guardado.</span>
      {/if}
      <button class="btn btn--ghost" type="button" onclick={() => void loadData()} disabled={saving}>
        Recargar
      </button>
      <button class="btn btn--primary" type="button" onclick={() => void saveSettings()} disabled={saving}>
        {saving ? 'Guardando…' : 'Guardar ajustes'}
      </button>
    </div>
  {/if}
</div>

<style>
  .layout-page {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 18px;
    padding: 24px 28px 36px;
    overflow-y: auto;
  }

  .page-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 18px;
  }

  .page-title {
    margin: 0 0 6px;
    font-size: 22px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.9);
  }

  .page-lead {
    margin: 0;
    max-width: 52rem;
    font-size: 13px;
    line-height: 1.55;
    color: rgba(255, 255, 255, 0.48);
  }

  .preview-link {
    color: #7ab8e8;
    text-decoration: none;
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }

  .state-box,
  .alert {
    max-width: 720px;
    padding: 14px 16px;
    border-radius: 10px;
    font-size: 13px;
  }

  .state-box {
    background: rgba(255, 255, 255, 0.04);
    color: rgba(255, 255, 255, 0.44);
  }

  .alert--error {
    background: rgba(220, 80, 80, 0.12);
    border: 1px solid rgba(220, 80, 80, 0.35);
    color: #ffb0b0;
  }

  .layout-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(260px, 1fr));
    gap: 16px;
    align-items: start;
  }

  .panel {
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 12px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }

  .panel--wide {
    grid-column: 1 / -1;
  }

  .panel-title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: rgba(255, 255, 255, 0.86);
  }

  .panel-lead {
    margin: -4px 0 0;
    font-size: 12px;
    line-height: 1.5;
    color: rgba(255, 255, 255, 0.42);
  }

  .field-row {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
  }

  .field--grow {
    flex: 1 1 140px;
  }

  .field--narrow {
    flex: 0 0 100px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .field label {
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: rgba(255, 255, 255, 0.42);
  }

  .field-help {
    margin: 0;
    font-size: 11px;
    line-height: 1.45;
    color: rgba(255, 255, 255, 0.34);
  }

  .input {
    width: 100%;
    padding: 9px 11px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.1);
    background: rgba(255, 255, 255, 0.05);
    color: #e8e8f4;
    font-size: 13px;
    font-family: inherit;
  }
  select.input {
    color-scheme: dark;
    background-color: #262632;
  }
  select.input option {
    background-color: #1b1b26;
    color: #e8e8f4;
  }

  .toggle-row {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 14px;
    padding: 12px 0;
    border-bottom: 1px solid rgba(255, 255, 255, 0.06);
  }

  .toggle-row:last-of-type {
    border-bottom: none;
  }

  .toggle-row strong {
    display: block;
    font-size: 13px;
    color: rgba(255, 255, 255, 0.82);
  }

  .toggle-row small {
    display: block;
    margin-top: 4px;
    font-size: 11px;
    line-height: 1.45;
    color: rgba(255, 255, 255, 0.38);
  }

  .toggle-row input,
  .type-chip input {
    accent-color: #7ab8e8;
  }

  .type-grid {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
  }

  .type-chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 9px 12px;
    border-radius: 999px;
    background: rgba(255, 255, 255, 0.05);
    border: 1px solid rgba(255, 255, 255, 0.08);
    color: rgba(255, 255, 255, 0.72);
    font-size: 12px;
  }

  .actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 10px;
  }

  .save-ok {
    margin-right: auto;
    font-size: 12px;
    color: #87d7a4;
  }

  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 9px 16px;
    border-radius: 8px;
    border: 1px solid transparent;
    font-size: 13px;
    font-weight: 600;
    font-family: inherit;
    cursor: pointer;
  }

  .btn--ghost {
    background: rgba(255, 255, 255, 0.05);
    border-color: rgba(255, 255, 255, 0.1);
    color: rgba(255, 255, 255, 0.72);
  }

  .btn--primary {
    background: #7ab8e8;
    color: #10131a;
  }

  .btn:disabled {
    opacity: 0.55;
    cursor: default;
  }
  .orn-row { display: flex; align-items: center; gap: 10px; }
  .orn-row .input { flex: 1; }
  .orn-preview { display: inline-flex; color: inherit; opacity: 0.85; }
  .orn-preview :global(svg) { height: 18px; width: auto; }
  .input--color { flex: 0 0 56px !important; padding: 2px; height: 32px; }
  .bg-thumb { display: block; margin-top: 8px; max-width: 100%; max-height: 90px; border-radius: 6px; border: 1px solid rgba(0,0,0,0.12); }
  .callout-grid { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
  .callout-row { display: grid; grid-template-columns: 170px minmax(0, 1fr) 34px 34px 34px 190px 120px; gap: 6px; align-items: center; }
  .callout-swatch { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; padding: 6px 8px; border-radius: 0 4px 4px 0;
    overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .callout-key { font-size: 11px; opacity: 0.6; }
</style>
