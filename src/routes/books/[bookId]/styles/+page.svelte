<script lang="ts">
  import { onMount } from 'svelte';
  import { page } from '$app/stores';
  import { getLayoutSettings, updateLayoutSettings } from '$lib/services/layout.service';
  import { deleteAsset, listAssets, pickAndImportAssets, updateAsset } from '$lib/services/assets.service';
  import {
    cssFontFamilyValue,
    ensureBookFontsLoaded,
    groupFontFamilies,
    type BookFontFamily,
  } from '$lib/services/book-fonts.service';
  import { DEFAULT_BOOK_FONT_STACK } from '$lib/core/editorial/block-render-css';
  import type { Asset } from '$lib/core/domain/asset';
  import ColorField from '$lib/components/ColorField.svelte';
  import { bookColorPalette } from '$lib/core/editorial/color-value';
  import { parseComponentsConfig, type ComponentsConfig } from '$lib/core/editorial/components-config';
  import {
    BOOK_STYLE_ROLE_CATALOG,
    cloneBookStyles,
    resolveBookStyles,
    updateBookStyles,
    buildDefaultBookStyles,
    buildBookStyleCss,
    type BookStyleDefinition,
    type BookStyleMap,
    type BookStyleRole,
  } from '$lib/services/styles.service';

  let bookId = $derived($page.params.bookId);

  let loading = $state(true);
  let saving = $state(false);
  let error = $state<string | null>(null);
  let saveOk = $state(false);

  let styles = $state<BookStyleMap | null>(null);
  let defaultStyles = $state<BookStyleMap | null>(null);
  let selectedRole = $state<BookStyleRole>('PARAGRAPH');

  import type { BookStyleTextTransform } from '$lib/core/editorial/book-styles';

  const textAlignOptions = [
    { value: 'left', label: 'Izquierda' },
    { value: 'center', label: 'Centrado' },
    { value: 'right', label: 'Derecha' },
    { value: 'justify', label: 'Justificado' },
  ] as const;

  const fontWeightOptions = [
    { value: 400, label: '400 · Regular' },
    { value: 500, label: '500 · Medio' },
    { value: 600, label: '600 · Semibold' },
    { value: 700, label: '700 · Bold' },
  ] as const;

  const textTransformOptions: { value: BookStyleTextTransform; label: string }[] = [
    { value: 'none',       label: 'Normal' },
    { value: 'uppercase',  label: 'MAYÚSCULAS' },
    { value: 'lowercase',  label: 'minúsculas' },
    { value: 'capitalize', label: 'Primera Mayúscula' },
  ];

  // Fuentes literarias disponibles en la mayoría de sistemas (Windows / macOS)
  interface FontPreset { label: string; value: string; category: string }
  const FONT_PRESETS: FontPreset[] = [
    // Serif clásico
    { label: 'Georgia',            value: 'Georgia, serif',                      category: 'Serif' },
    { label: 'Garamond',           value: 'Garamond, "EB Garamond", serif',      category: 'Serif' },
    { label: 'Palatino',           value: '"Palatino Linotype", Palatino, serif', category: 'Serif' },
    { label: 'Book Antiqua',       value: '"Book Antiqua", Palatino, serif',      category: 'Serif' },
    { label: 'Times New Roman',    value: '"Times New Roman", Times, serif',      category: 'Serif' },
    { label: 'Cambria',            value: 'Cambria, "Hoefler Text", serif',       category: 'Serif' },
    // Tipografía a máquina
    { label: 'Courier New',        value: '"Courier New", Courier, monospace',    category: 'Monoespaciada' },
    { label: 'Lucida Console',     value: '"Lucida Console", Monaco, monospace',  category: 'Monoespaciada' },
    { label: 'Consolas',           value: 'Consolas, "Courier New", monospace',   category: 'Monoespaciada' },
    // Sans-serif moderno
    { label: 'Helvetica / Arial',  value: '"Helvetica Neue", Arial, sans-serif',  category: 'Sans-serif' },
    { label: 'Calibri',            value: 'Calibri, "Gill Sans", sans-serif',     category: 'Sans-serif' },
    { label: 'Trebuchet MS',       value: '"Trebuchet MS", sans-serif',           category: 'Sans-serif' },
    { label: 'Verdana',            value: 'Verdana, Geneva, sans-serif',          category: 'Sans-serif' },
    { label: 'Futura / Century Gothic', value: '"Century Gothic", Futura, sans-serif', category: 'Sans-serif' },
  ];

  // ── Fuentes propias del libro ─────────────────────────────────────────────
  let fontAssets   = $state<Asset[]>([]);
  let bookFamilies = $derived<BookFontFamily[]>(groupFontFamilies(fontAssets));
  let fontsBusy    = $state(false);
  let fontsMsg     = $state<string | null>(null);
  /** Fuente base del libro (LayoutSettings.bodyFontFamily). */
  let baseFont        = $state<string>(DEFAULT_BOOK_FONT_STACK);
  let savedBaseFont   = $state<string>(DEFAULT_BOOK_FONT_STACK);
  /** Familia en edición de nombre (clave = nombre actual). */
  let renaming     = $state<{ from: string; to: string } | null>(null);

  /** Presets del sistema + familias propias (primero), para chips y selector de base. */
  let allFontOptions = $derived<FontPreset[]>([
    ...bookFamilies.map(f => ({ label: f.family, value: cssFontFamilyValue(f.family), category: 'Fuentes del libro' })),
    ...FONT_PRESETS,
  ]);
  let fontCategories = $derived(
    bookFamilies.length > 0
      ? ['Fuentes del libro', 'Serif', 'Monoespaciada', 'Sans-serif']
      : ['Serif', 'Monoespaciada', 'Sans-serif'],
  );

  /** Primera familia de un valor CSS, normalizada («'Courier Prime', monospace» → «courier prime»). */
  function primaryFamily(v: string | null | undefined): string {
    return (v ?? '').split(',')[0].replace(/['"]/g, '').trim().toLowerCase();
  }

  function variantLabel(v: { weight: number; style: 'normal' | 'italic' }): string {
    const names: Record<number, string> = {
      100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium',
      600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black',
    };
    const n = names[v.weight] ?? String(v.weight);
    return v.style === 'italic' ? (v.weight === 400 ? 'Italic' : `${n} Italic`) : n;
  }

  async function loadFonts() {
    const all = await listAssets(bookId);
    fontAssets = all.filter(a => a.assetType === 'font');
    await ensureBookFontsLoaded(bookId, all);
  }

  async function importFonts() {
    fontsBusy = true;
    fontsMsg = null;
    try {
      const imported = await pickAndImportAssets(bookId, 'font');
      await loadFonts();
      if (imported.length) {
        const fams = [...new Set(imported.map(a => a.fontFamily).filter(Boolean))];
        fontsMsg = `Importadas ${imported.length} variante(s): ${fams.join(', ')}.`;
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      fontsBusy = false;
    }
  }

  async function removeFamily(fam: BookFontFamily) {
    if (!confirm(`¿Quitar la fuente «${fam.family}» del libro? Los estilos que la usen volverán a la fuente de reserva.`)) return;
    fontsBusy = true;
    try {
      for (const v of fam.variants) await deleteAsset(v.assetId);
      await loadFonts();
    } finally {
      fontsBusy = false;
    }
  }

  async function commitRename() {
    if (!renaming) return;
    const { from, to } = renaming;
    const next = to.trim();
    renaming = null;
    if (!next || next === from) return;
    const fam = bookFamilies.find(f => f.family === from);
    if (!fam) return;
    fontsBusy = true;
    try {
      for (const v of fam.variants) await updateAsset(v.assetId, { fontFamily: next });
      // Actualizar referencias en estilos y fuente base
      const oldCss = cssFontFamilyValue(from);
      const newCss = cssFontFamilyValue(next);
      if (styles) {
        const updated = { ...styles };
        for (const k of Object.keys(updated) as BookStyleRole[]) {
          if (updated[k].fontFamily === oldCss) updated[k] = { ...updated[k], fontFamily: newCss };
        }
        styles = updated;
      }
      if (baseFont === oldCss) baseFont = newCss;
      await loadFonts();
    } finally {
      fontsBusy = false;
    }
  }

  let currentStyle = $derived(styles?.[selectedRole] ?? null);
  let componentsConfig = $state<ComponentsConfig | null>(null);
  let colorPalette = $derived(
    bookColorPalette(styles ? Object.values(styles).map(s => s.color) : [], componentsConfig),
  );
  let currentMeta = $derived(BOOK_STYLE_ROLE_CATALOG.find(entry => entry.role === selectedRole) ?? BOOK_STYLE_ROLE_CATALOG[0]);
  let selectedPreviewCss = $derived(currentStyle ? buildBookStyleCss(currentStyle) : '');

  onMount(async () => {
    await loadData();
  });

  async function loadData() {
    loading = true;
    error = null;
    try {
      const layout = await getLayoutSettings(bookId);
      defaultStyles = buildDefaultBookStyles(layout);
      styles = resolveBookStyles(layout);
      componentsConfig = parseComponentsConfig(layout.componentsConfigJson);
      baseFont = layout.bodyFontFamily?.trim() || DEFAULT_BOOK_FONT_STACK;
      savedBaseFont = baseFont;
      await loadFonts();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  function patchSelectedStyle(patch: Partial<BookStyleDefinition>) {
    if (!styles || !currentStyle) return;
    styles = {
      ...styles,
      [selectedRole]: {
        ...styles[selectedRole],
        ...patch,
      },
    };
  }

  function resetSelectedStyle() {
    if (!styles || !defaultStyles) return;
    styles = {
      ...styles,
      [selectedRole]: cloneBookStyles(defaultStyles)[selectedRole],
    };
  }

  async function saveStyles() {
    if (!styles) return;
    saving = true;
    error = null;
    saveOk = false;
    try {
      await updateBookStyles(bookId, styles);
      if (baseFont !== savedBaseFont) {
        await updateLayoutSettings(bookId, { bodyFontFamily: baseFont });
        savedBaseFont = baseFont;
      }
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
</script>

<svelte:head>
  <title>Estilos — MIDOO BOOKS</title>
</svelte:head>

<div class="styles-page">
  <header class="page-head">
    <div>
      <h1 class="page-title">Estilos del libro</h1>
      <p class="page-lead">
        Ajusta los estilos globales del libro para títulos, texto corrido, citas, TOC y apertura de capítulo.
      </p>
    </div>
    <div class="head-actions">
      <a class="preview-link" href="/books/{bookId}/preview">Abrir preview</a>
      <button type="button" class="save-btn" onclick={() => void saveStyles()} disabled={saving || loading || !styles}>
        {saving ? 'Guardando…' : 'Guardar estilos'}
      </button>
    </div>
  </header>

  {#if error}
    <div class="state-box state-box--error">{error}</div>
  {/if}

  {#if loading}
    <div class="state-box">Cargando estilos editoriales…</div>
  {:else if styles && currentStyle}
    <section class="panel fonts-panel" aria-labelledby="fonts-title">
      <div class="fonts-panel__head">
        <div>
          <h2 class="panel-title" id="fonts-title">Fuentes del libro</h2>
          <p class="field-hint">
            Importa los archivos de tus fuentes (.ttf, .otf, .woff, .woff2). Se guardan con el libro y se usan
            igual en la vista previa, el PDF y el EPUB. Usa fuentes cuya licencia permita incrustarlas
            (por ejemplo, las de Google Fonts con licencia OFL).
          </p>
        </div>
        <button type="button" class="save-btn" onclick={() => void importFonts()} disabled={fontsBusy}>
          {fontsBusy ? 'Importando…' : '+ Importar fuentes'}
        </button>
      </div>

      {#if fontsMsg}<p class="save-ok">{fontsMsg}</p>{/if}

      {#if bookFamilies.length > 0}
        <ul class="font-family-list">
          {#each bookFamilies as fam (fam.family)}
            <li class="font-family-item">
              {#if renaming?.from === fam.family}
                <input
                  class="input font-rename"
                  bind:value={renaming.to}
                  onkeydown={(e) => { if (e.key === 'Enter') void commitRename(); if (e.key === 'Escape') renaming = null; }}
                  onblur={() => void commitRename()}
                  aria-label="Nuevo nombre de la familia"
                />
              {:else}
                <span class="font-family-item__name" style="font-family:{cssFontFamilyValue(fam.family)}">{fam.family}</span>
              {/if}
              <span class="font-family-item__variants">{fam.variants.map(variantLabel).join(' · ')}</span>
              <span class="font-family-item__actions">
                <button type="button" class="font-clear-btn" onclick={() => { renaming = { from: fam.family, to: fam.family }; }}>Renombrar</button>
                <button type="button" class="font-clear-btn" onclick={() => void removeFamily(fam)} disabled={fontsBusy}>Quitar</button>
              </span>
            </li>
          {/each}
        </ul>
      {/if}

      <div class="field base-font-field">
        <label for="base-font">Fuente base del libro</label>
        <select id="base-font" class="input" bind:value={baseFont}>
          {#each allFontOptions as opt (opt.value)}
            <option value={opt.value}>{opt.label}{opt.category === 'Fuentes del libro' ? ' (del libro)' : ''}</option>
          {/each}
          {#if !allFontOptions.some(o => o.value === baseFont)}
            <option value={baseFont}>{baseFont}</option>
          {/if}
        </select>
        <p class="field-hint">La usan todos los estilos que no tengan una familia propia. Se aplica al pulsar «Guardar estilos».</p>
      </div>
    </section>

    <div class="styles-grid">
      <aside class="panel panel--list">
        <h2 class="panel-title">Estilos base</h2>
        <div class="style-list">
          {#each BOOK_STYLE_ROLE_CATALOG as entry (entry.role)}
            <button
              type="button"
              class="style-item"
              class:style-item--active={entry.role === selectedRole}
              onclick={() => { selectedRole = entry.role; }}
            >
              <div class="style-item__header">
                <span class="style-item__label">{entry.label}</span>
                {#if entry.blockTypeHint}
                  <span class="style-item__block-chip">{entry.blockTypeHint}</span>
                {/if}
              </div>
              <span class="style-item__desc">{entry.description}</span>
            </button>
          {/each}
        </div>
      </aside>

      <section class="panel panel--editor">
        <div class="editor-head">
          <div>
            <h2 class="panel-title">{currentMeta.label}</h2>
            <p class="panel-lead">{currentMeta.description}</p>
          </div>
          <button type="button" class="ghost-btn" onclick={resetSelectedStyle}>Restaurar este estilo</button>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="font-size">Font size (pt)</label>
            <input
              id="font-size"
              class="input"
              type="number"
              min="8"
              max="72"
              step="0.1"
              value={currentStyle.fontSize}
              oninput={(e) => patchSelectedStyle({ fontSize: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
          <div class="field field--grow">
            <label for="line-height">Line height</label>
            <input
              id="line-height"
              class="input"
              type="number"
              min="1"
              max="2.4"
              step="0.05"
              value={currentStyle.lineHeight}
              oninput={(e) => patchSelectedStyle({ lineHeight: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="text-align">Alineación</label>
            <select
              id="text-align"
              class="input"
              value={currentStyle.textAlign}
              onchange={(e) => patchSelectedStyle({ textAlign: (e.currentTarget as HTMLSelectElement).value as typeof currentStyle.textAlign })}
            >
              {#each textAlignOptions as option}
                <option value={option.value}>{option.label}</option>
              {/each}
            </select>
          </div>
          <div class="field field--grow">
            <label for="font-weight">Peso</label>
            <select
              id="font-weight"
              class="input"
              value={String(currentStyle.fontWeight)}
              onchange={(e) => patchSelectedStyle({ fontWeight: Number((e.currentTarget as HTMLSelectElement).value) as typeof currentStyle.fontWeight })}
            >
              {#each fontWeightOptions as option}
                <!-- value como texto: el <select> compara con String(fontWeight) -->
                <option value={String(option.value)}>{option.label}</option>
              {/each}
            </select>
          </div>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="margin-top">Espacio antes (pt)</label>
            <input
              id="margin-top"
              class="input"
              type="number"
              min="0"
              max="240"
              step="0.5"
              value={currentStyle.marginTop}
              oninput={(e) => patchSelectedStyle({ marginTop: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
          <div class="field field--grow">
            <label for="margin-bottom">Espacio después (pt)</label>
            <input
              id="margin-bottom"
              class="input"
              type="number"
              min="0"
              max="72"
              step="0.5"
              value={currentStyle.marginBottom}
              oninput={(e) => patchSelectedStyle({ marginBottom: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
        </div>

        <div class="field-row">
          <div class="field field--grow">
            <label for="letter-spacing">Letter spacing (em)</label>
            <input
              id="letter-spacing"
              class="input"
              type="number"
              min="-0.1"
              max="0.4"
              step="0.01"
              value={currentStyle.letterSpacing}
              oninput={(e) => patchSelectedStyle({ letterSpacing: Number((e.currentTarget as HTMLInputElement).value) })}
            />
          </div>
          <div class="field field--grow">
            <label for="max-width">Max width (%)</label>
            <input
              id="max-width"
              class="input"
              type="number"
              min="20"
              max="100"
              step="1"
              value={currentStyle.maxWidth ?? ''}
              placeholder="Sin límite"
              oninput={(e) => {
                const raw = (e.currentTarget as HTMLInputElement).value;
                patchSelectedStyle({ maxWidth: raw === '' ? null : Number(raw) });
              }}
            />
          </div>
        </div>

        <div class="field">
          <label for="color">Color (opcional)</label>
          <ColorField
            id="color"
            value={currentStyle.color}
            inheritedLabel="Sin color: usa el color de texto de la página. Para un solo bloque, usa Contenido → inspector → Color del texto."
            clearLabel="Quitar"
            palette={colorPalette}
            oninput={(c) => patchSelectedStyle({ color: c })}
            onchange={(c) => patchSelectedStyle({ color: c })}
          />
        </div>

        <!-- ── Tipografía extendida ─────────────────────────────────────── -->
        <div class="field-section-title">Tipografía</div>

        <div class="field">
          <label for="text-transform">Transformación de texto</label>
          <select
            id="text-transform"
            class="input"
            value={currentStyle.textTransform ?? 'none'}
            onchange={(e) => patchSelectedStyle({ textTransform: (e.currentTarget as HTMLSelectElement).value as BookStyleTextTransform })}
          >
            {#each textTransformOptions as opt}
              <option value={opt.value}>{opt.label}</option>
            {/each}
          </select>
        </div>

        <div class="field">
          <label>Familia tipográfica</label>
          <p class="field-hint">
            Vacío = usa la fuente base del libro. Elige una fuente o escribe el nombre de otra instalada.
          </p>
          <!-- Chips de presets agrupados -->
          <div class="font-preset-groups">
            {#each fontCategories as category}
              <div class="font-preset-group">
                <span class="font-preset-group__label">{category}</span>
                <div class="font-preset-chips">
                  {#each allFontOptions.filter(f => f.category === category) as preset}
                    <button
                      type="button"
                      class="font-chip"
                      class:font-chip--active={!!currentStyle.fontFamily && primaryFamily(currentStyle.fontFamily) === primaryFamily(preset.value)}
                      style="font-family:{preset.value}"
                      onclick={() => patchSelectedStyle({
                        fontFamily: primaryFamily(currentStyle.fontFamily) === primaryFamily(preset.value) ? null : preset.value
                      })}
                      title={preset.value}
                    >{preset.label}</button>
                  {/each}
                </div>
              </div>
            {/each}
          </div>
          <!-- Input para familia personalizada -->
          <input
            id="font-family-custom"
            class="input input--mono"
            type="text"
            value={currentStyle.fontFamily ?? ''}
            placeholder='Vacío = fuente base · o escribe: "Playfair Display", serif'
            oninput={(e) => {
              const raw = (e.currentTarget as HTMLInputElement).value.trim();
              patchSelectedStyle({ fontFamily: raw || null });
            }}
          />
          {#if currentStyle.fontFamily}
            <button
              type="button"
              class="font-clear-btn"
              onclick={() => patchSelectedStyle({ fontFamily: null })}
            >✕ Usar la fuente base del libro</button>
          {/if}
        </div>

        <div class="sample-card">
          <span class="sample-card__eyebrow">Vista rápida</span>
          <div class="sample-card__sheet">
            <div class="sample-card__text" style="font-family:{baseFont};{selectedPreviewCss}">
              {currentMeta.sampleText}
            </div>
          </div>
          <p class="sample-card__hint">
            Guarda y abre la vista previa para ver el efecto real sobre la paginación y la composición del libro.
          </p>
        </div>

        {#if saveOk}
          <p class="save-ok">Estilos guardados correctamente.</p>
        {/if}
      </section>
    </div>
  {/if}
</div>

<style>
  .styles-page {
    flex: 1;
    display: flex;
    flex-direction: column;
    padding: 20px 24px 32px;
    min-height: 0;
    /* El layout del libro (.book-main) usa overflow: hidden; cada módulo gestiona su scroll */
    overflow-y: auto;
  }
  .styles-page > * {
    flex-shrink: 0;
  }
  .page-head {
    width: 100%;
    max-width: 1180px;
    margin: 0 auto 18px;
    display: flex;
    justify-content: space-between;
    gap: 16px;
    align-items: flex-start;
  }
  .page-title {
    margin: 0 0 6px;
    font-size: 30px;
    line-height: 1.1;
    color: rgba(255,255,255,0.96);
  }
  .page-lead {
    margin: 0;
    max-width: 700px;
    font-size: 14px;
    line-height: 1.55;
    color: rgba(255,255,255,0.58);
  }
  .head-actions {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .preview-link,
  .save-btn,
  .ghost-btn,
  .style-item {
    font-family: inherit;
  }
  .preview-link,
  .save-btn,
  .ghost-btn {
    border-radius: 10px;
    text-decoration: none;
    transition: border-color 0.14s, background 0.14s, color 0.14s;
  }
  .preview-link {
    padding: 10px 14px;
    border: 1px solid rgba(255,255,255,0.1);
    color: rgba(255,255,255,0.8);
    background: rgba(255,255,255,0.04);
  }
  .save-btn {
    padding: 10px 14px;
    border: 1px solid rgba(122,184,232,0.34);
    background: rgba(122,184,232,0.14);
    color: #d8ecff;
    cursor: pointer;
  }
  .save-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .ghost-btn {
    padding: 8px 12px;
    border: 1px solid rgba(255,255,255,0.12);
    background: rgba(255,255,255,0.04);
    color: rgba(255,255,255,0.72);
    cursor: pointer;
  }
  .state-box {
    max-width: 1180px;
    margin: 0 auto;
    width: 100%;
    padding: 14px 16px;
    border-radius: 14px;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.08);
    color: rgba(255,255,255,0.7);
  }
  .state-box--error {
    background: rgba(220,80,80,0.12);
    border-color: rgba(220,80,80,0.35);
    color: #ffb9b9;
    margin-bottom: 14px;
  }
  .styles-grid {
    width: 100%;
    max-width: 1180px;
    margin: 0 auto;
    display: grid;
    grid-template-columns: 260px minmax(0, 1fr);
    gap: 16px;
  }
  .fonts-panel {
    margin-bottom: 16px;
  }
  .fonts-panel__head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
  }
  .fonts-panel__head .save-btn { flex-shrink: 0; }
  .font-family-list {
    list-style: none;
    margin: 12px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .font-family-item {
    display: grid;
    grid-template-columns: minmax(160px, 1fr) 2fr auto;
    align-items: center;
    gap: 12px;
    padding: 8px 12px;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.04);
    border: 1px solid rgba(255, 255, 255, 0.07);
  }
  .font-family-item__name { font-size: 18px; color: #fff; }
  .font-family-item__variants { font-size: 12px; color: rgba(255, 255, 255, 0.6); }
  .font-family-item__actions { display: flex; gap: 6px; }
  .font-rename { max-width: 260px; }
  .base-font-field { margin-top: 14px; max-width: 420px; }

  .panel {
    border-radius: 18px;
    background: rgba(255,255,255,0.03);
    border: 1px solid rgba(255,255,255,0.08);
    padding: 18px;
  }
  .panel-title {
    margin: 0 0 8px;
    font-size: 14px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: rgba(255,255,255,0.88);
  }
  .panel-lead {
    margin: 0;
    font-size: 13px;
    line-height: 1.5;
    color: rgba(255,255,255,0.52);
  }
  .style-list {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-top: 14px;
  }
  .style-item {
    width: 100%;
    text-align: left;
    border-radius: 12px;
    padding: 12px 13px;
    border: 1px solid rgba(255,255,255,0.08);
    background: rgba(255,255,255,0.03);
    color: inherit;
    cursor: pointer;
  }
  .style-item--active {
    border-color: rgba(122,184,232,0.55);
    background: rgba(122,184,232,0.12);
  }
  .style-item__header {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  .style-item__label {
    font-size: 13px;
    font-weight: 700;
    color: rgba(255,255,255,0.88);
  }
  .style-item__block-chip {
    padding: 1px 6px;
    border-radius: 4px;
    background: rgba(122,184,232,0.14);
    border: 1px solid rgba(122,184,232,0.28);
    color: rgba(122,184,232,0.9);
    font-size: 10px;
    font-weight: 600;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .style-item--active .style-item__block-chip {
    background: rgba(122,184,232,0.22);
    border-color: rgba(122,184,232,0.5);
  }
  .style-item__desc {
    display: block;
    margin-top: 4px;
    font-size: 11px;
    line-height: 1.45;
    color: rgba(255,255,255,0.42);
  }
  .editor-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 16px;
  }
  .field,
  .field-row {
    margin-bottom: 14px;
  }
  .field-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
  }
  .field label {
    display: block;
    margin-bottom: 6px;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: rgba(255,255,255,0.52);
  }
  .field-hint {
    font-size: 11px;
    color: rgba(255,255,255,0.35);
    margin: 0 0 8px;
    line-height: 1.5;
  }
  /* Separador de sección en el editor */
  .field-section-title {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: rgba(122,184,232,0.55);
    border-top: 1px solid rgba(255,255,255,0.07);
    padding-top: 14px;
    margin-bottom: 12px;
    margin-top: 4px;
  }
  .input {
    width: 100%;
    border-radius: 10px;
    border: 1px solid rgba(255,255,255,0.1);
    background: rgba(255,255,255,0.05);
    color: rgba(255,255,255,0.92);
    padding: 10px 12px;
    font-size: 13px;
    color-scheme: dark;
  }
  .input--mono {
    font-family: 'Courier New', monospace;
    font-size: 12px;
    margin-top: 8px;
  }
  /* ── Fuentes: grupos de presets ─────────────────────────────────────── */
  .font-preset-groups {
    display: flex;
    flex-direction: column;
    gap: 10px;
    margin-bottom: 10px;
  }
  .font-preset-group__label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: rgba(255,255,255,0.3);
    display: block;
    margin-bottom: 6px;
  }
  .font-preset-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .font-chip {
    padding: 5px 11px;
    border-radius: 7px;
    border: 1px solid rgba(255,255,255,0.1);
    background: rgba(255,255,255,0.04);
    color: rgba(255,255,255,0.65);
    font-size: 12px;
    cursor: pointer;
    transition: background 0.1s, border-color 0.1s, color 0.1s;
    line-height: 1.3;
  }
  .font-chip:hover {
    background: rgba(255,255,255,0.09);
    color: rgba(255,255,255,0.9);
    border-color: rgba(255,255,255,0.22);
  }
  .font-chip--active {
    background: rgba(122,184,232,0.15) !important;
    border-color: rgba(122,184,232,0.55) !important;
    color: #c8e6ff !important;
  }
  .font-clear-btn {
    margin-top: 6px;
    font-size: 11px;
    color: rgba(220,100,100,0.75);
    background: transparent;
    border: none;
    cursor: pointer;
    padding: 0;
    font-family: inherit;
  }
  .font-clear-btn:hover { color: #e07070; }
  .sample-card {
    margin-top: 20px;
    border-radius: 16px;
    padding: 16px;
    background: rgba(8, 10, 18, 0.72);
    border: 1px solid rgba(122,184,232,0.12);
  }
  .sample-card__eyebrow {
    display: inline-block;
    font-size: 11px;
    text-transform: uppercase;
    letter-spacing: 0.1em;
    color: rgba(255,255,255,0.42);
    margin-bottom: 10px;
  }
  .sample-card__sheet {
    min-height: 220px;
    border-radius: 10px;
    background: #fafaf8;
    padding: 26px;
    color: #1a1a22;
    display: flex;
    align-items: flex-start;
  }
  .sample-card__text {
    width: 100%;
  }
  .sample-card__hint,
  .save-ok {
    margin: 10px 0 0;
    font-size: 12px;
    line-height: 1.45;
  }
  .sample-card__hint {
    color: rgba(255,255,255,0.44);
  }
  .save-ok {
    color: #b9f3cb;
  }
  @media (max-width: 980px) {
    .page-head,
    .editor-head,
    .styles-grid,
    .field-row,
    .head-actions {
      display: flex;
      flex-direction: column;
    }
    .styles-grid {
      gap: 14px;
    }
  }
</style>
