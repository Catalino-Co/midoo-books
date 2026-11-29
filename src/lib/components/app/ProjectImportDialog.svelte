<script lang="ts">
  /**
   * ProjectImportDialog.svelte — «Importar proyecto»: muestra lo que se leyó de la
   * carpeta (libro.yaml), los avisos y el formato, e importa el libro completo.
   */
  import type { ProjectBundle } from '$lib/core/editorial/project-manifest';
  import { TECHNICAL_FORMATS } from '$lib/core/editorial/book-templates';
  import { sectionTypeLabel } from '$lib/core/editorial/section-type-catalog';
  import {
    importProject,
    previewProject,
    reloadProject,
    type ProjectImportResult,
  } from '$lib/services/project-import.service';

  let { bundle: initial, onClose, onImported }: {
    bundle: ProjectBundle;
    onClose: () => void;
    onImported: (r: ProjectImportResult) => void;
  } = $props();

  // El diálogo trabaja con su copia (se puede volver a leer la carpeta).
  // svelte-ignore state_referenced_locally
  let bundle = $state<ProjectBundle>(initial);
  // svelte-ignore state_referenced_locally
  let format = $state(initial.manifest.format);
  let busy = $state(false);
  let step = $state('');
  let error = $state<string | null>(null);
  let showAllWarnings = $state(false);

  let preview = $derived(bundle.errors.length ? null : previewProject(bundle));
  let warnings = $derived([...bundle.warnings, ...(preview?.warnings ?? [])]);
  let fileCount = $derived(Object.keys(bundle.texts).length);
  let technical = $derived(bundle.manifest.template === 'technical');

  async function reload() {
    error = null;
    try {
      bundle = await reloadProject();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  async function run() {
    busy = true;
    error = null;
    try {
      const r = await importProject(bundle, { format }, (s) => { step = s; });
      onImported(r);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      busy = false;
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !busy) onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="pi-overlay" role="presentation" onclick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
  <div class="pi-dialog" role="dialog" aria-modal="true" aria-labelledby="pi-title">
    <header class="pi-head">
      <div>
        <h2 id="pi-title">Importar proyecto</h2>
        <p class="pi-lead">{bundle.manifestFile || bundle.rootDir}</p>
      </div>
      <button class="pi-x" type="button" aria-label="Cerrar" onclick={onClose} disabled={busy}>×</button>
    </header>

    {#if error}<div class="pi-alert pi-alert--error">{error}</div>{/if}

    <div class="pi-body">
      {#if bundle.errors.length}
        <div class="pi-alert pi-alert--error">
          <strong>No se puede importar todavía:</strong>
          <ul>{#each bundle.errors as e}<li>{e}</li>{/each}</ul>
          Corrige libro.yaml y pulsa «Volver a leer».
        </div>
      {:else if preview}
        <dl class="pi-facts">
          <dt>Libro</dt><dd><strong>{bundle.manifest.title}</strong>{#if bundle.manifest.subtitle}{` — ${bundle.manifest.subtitle}`}{/if}</dd>
          {#if bundle.manifest.author}<dt>Autor</dt><dd>{bundle.manifest.author}</dd>{/if}
          <dt>Contenido</dt>
          <dd>{preview.stats.sections} secciones · {preview.stats.blocks.toLocaleString('es')} bloques · {fileCount} archivos Markdown</dd>
          <dt>Recursos</dt>
          <dd>
            {bundle.diagrams.filter(d => d.path).length} diagramas ·
            {bundle.fontPaths.length} fuentes del proyecto ·
            {bundle.coverPath ? 'portada con imagen' : 'sin imagen de portada'}
          </dd>
          <dt>Plantilla</dt><dd>{technical ? 'Libro técnico (incluye Source Serif 4, Inter y JetBrains Mono)' : 'Ninguna (ajustes por defecto)'}</dd>
        </dl>

        {#if technical}
          <label class="pi-field">
            <span>Formato</span>
            <select bind:value={format} disabled={busy}>
              {#each TECHNICAL_FORMATS as f (f.id)}<option value={f.id}>{f.label}</option>{/each}
            </select>
            <small>Puedes cambiarlo después en Maqueta; el EPUB no depende del formato.</small>
          </label>
        {/if}

        <details class="pi-sections">
          <summary>Secciones ({preview.sections.length})</summary>
          <ol>
            {#each preview.sections as s, i (i)}
              <li><span class="pi-type">{sectionTypeLabel(s.sectionType)}</span> {s.title} <span class="pi-count">{s.blocks.length}</span></li>
            {/each}
          </ol>
        </details>

        {#if warnings.length}
          <div class="pi-warn">
            <strong>{warnings.length} {warnings.length === 1 ? 'aviso' : 'avisos'}</strong> (se puede importar igualmente)
            <ul>
              {#each showAllWarnings ? warnings : warnings.slice(0, 5) as w}<li>{w}</li>{/each}
            </ul>
            {#if warnings.length > 5}
              <button type="button" class="pi-link" onclick={() => { showAllWarnings = !showAllWarnings; }}>
                {showAllWarnings ? 'Ver menos' : `Ver los ${warnings.length}`}
              </button>
            {/if}
          </div>
        {/if}
      {/if}
    </div>

    <footer class="pi-foot">
      {#if busy}<span class="pi-step">{step}…</span>{/if}
      <button class="pi-btn pi-btn--ghost" type="button" onclick={() => void reload()} disabled={busy}>Volver a leer</button>
      <button class="pi-btn pi-btn--primary" type="button" onclick={() => void run()} disabled={busy || !!bundle.errors.length}>
        {busy ? 'Importando…' : 'Importar como libro nuevo'}
      </button>
    </footer>
  </div>
</div>

<style>
  .pi-overlay {
    position: fixed; inset: 0; z-index: 1000;
    display: flex; align-items: center; justify-content: center;
    background: rgba(5, 5, 12, 0.66); padding: 24px;
  }
  .pi-dialog {
    width: min(680px, 100%); max-height: min(760px, 100%);
    display: flex; flex-direction: column;
    background: var(--editor-surface-panel, #1a1a2e); color: var(--editor-text, #e8e8f4);
    border: 1px solid var(--editor-border-strong, rgba(255,255,255,0.1)); border-radius: 14px;
    box-shadow: var(--editor-shadow-popover, 0 12px 28px rgba(0,0,0,0.45));
    font-family: 'Helvetica Neue', Arial, sans-serif;
  }
  .pi-head { display: flex; gap: 16px; align-items: flex-start; padding: 22px 24px 10px; }
  .pi-head h2 { margin: 0 0 6px; font-size: 18px; }
  .pi-lead { margin: 0; font-size: 12px; color: var(--editor-text-soft, rgba(255,255,255,0.65)); word-break: break-all; }
  .pi-x { margin-left: auto; background: none; border: 0; color: inherit; font-size: 22px; cursor: pointer; opacity: 0.7; }
  .pi-body { overflow: auto; padding: 6px 24px 12px; display: flex; flex-direction: column; gap: 14px; }
  .pi-alert { margin: 6px 24px; padding: 9px 12px; border-radius: 8px; font-size: 13px; }
  .pi-body .pi-alert { margin: 0; }
  .pi-alert--error { background: rgba(255, 120, 110, 0.14); color: #ffb3ab; }
  .pi-alert ul, .pi-warn ul { margin: 6px 0; padding-left: 18px; }
  .pi-facts { display: grid; grid-template-columns: 92px 1fr; gap: 6px 12px; margin: 0; font-size: 13px; }
  .pi-facts dt { color: var(--editor-text-soft, rgba(255,255,255,0.6)); }
  .pi-facts dd { margin: 0; }
  .pi-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; }
  .pi-field select { padding: 6px 8px; border-radius: 7px; background: rgba(255,255,255,0.06); color: inherit; border: 1px solid rgba(255,255,255,0.14); }
  .pi-field small { font-size: 11.5px; color: var(--editor-text-soft, rgba(255,255,255,0.6)); }
  .pi-sections { font-size: 12.5px; }
  .pi-sections summary { cursor: pointer; font-weight: 600; }
  .pi-sections ol { margin: 8px 0 0; padding-left: 22px; max-height: 220px; overflow: auto; }
  .pi-sections li { padding: 2px 0; }
  .pi-type { display: inline-block; min-width: 92px; color: var(--editor-text-soft, rgba(255,255,255,0.6)); }
  .pi-count { float: right; opacity: 0.55; font-variant-numeric: tabular-nums; }
  .pi-warn { font-size: 12.5px; padding: 9px 12px; border-radius: 8px; background: rgba(240, 190, 90, 0.12); color: #f2d39b; }
  .pi-link { background: none; border: 0; color: inherit; text-decoration: underline; cursor: pointer; padding: 0; font: inherit; }
  .pi-foot { display: flex; gap: 10px; align-items: center; justify-content: flex-end; padding: 14px 24px 20px; border-top: 1px solid var(--editor-border, rgba(255,255,255,0.06)); }
  .pi-step { margin-right: auto; font-size: 12.5px; color: var(--editor-text-soft, rgba(255,255,255,0.7)); }
  .pi-btn {
    font: 600 12.5px 'Helvetica Neue', Arial, sans-serif; padding: 7px 13px; border-radius: 8px; cursor: pointer;
    background: rgba(255,255,255,0.08); color: inherit; border: 1px solid rgba(255,255,255,0.12);
  }
  .pi-btn:disabled { opacity: 0.45; cursor: default; }
  .pi-btn--primary { background: var(--editor-accent, #7ab8e8); color: #0b0b16; border-color: transparent; }
  .pi-btn--ghost { background: transparent; }
</style>
