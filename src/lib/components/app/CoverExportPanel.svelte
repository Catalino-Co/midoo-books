<script lang="ts">
  /**
   * CoverExportPanel.svelte — Exportar → Portadas: portada JPG para la tienda y
   * cubierta de impresión para KDP (contraportada + lomo + portada) con vista previa,
   * medidas y avisos. Solo en la app de escritorio.
   */
  import { onMount } from 'svelte';
  import { getBook } from '$lib/services/books.service';
  import {
    coversAvailable, coverThumbnailUrl, exportPrintCover, exportStoreCover, type PrintPaper,
  } from '$lib/services/covers.service';
  import { MM_PER_INCH, PRINT_PAPERS } from '$lib/core/editorial/print-cover';
  import PrintCoverSheet from '$lib/components/book/PrintCoverSheet.svelte';

  let { bookId }: { bookId: string } = $props();

  let available = $state(false);
  let title = $state('libro');
  let thumb = $state<string | null>(null);
  let paper = $state<PrintPaper>('white');
  let busy = $state<'jpg' | 'pdf' | null>(null);
  let msg = $state<{ kind: 'ok' | 'error'; text: string } | null>(null);

  // Vista previa de la cubierta: PrintCoverSheet con guías, escalado al ancho del panel.
  // (Un iframe no sirve: Electron no inyecta el preload en subframes.)
  let showPreview = $state(false);
  let previewKey = $state(0);
  let info = $state<PrintCoverInfo | null>(null);
  let previewError = $state<string | null>(null);
  let boxW = $state(800);
  const PX = 96 / 25.4;

  const paperKey = () => `midoo:cover-paper:${bookId}`;

  onMount(async () => {
    available = coversAvailable();
    if (!available) return;
    try { const p = localStorage.getItem(paperKey()); if (p && PRINT_PAPERS.some(x => x.id === p)) paper = p as PrintPaper; } catch { /* sin almacenamiento */ }
    title = (await getBook(bookId))?.title ?? 'libro';
    thumb = await coverThumbnailUrl(bookId);
  });

  function setPaper(p: PrintPaper) {
    paper = p;
    try { localStorage.setItem(paperKey(), p); } catch { /* sin almacenamiento */ }
    if (showPreview) reloadPreview();
  }

  function reloadPreview() {
    info = null;
    previewError = null;
    previewKey++;
  }


  async function doJpg() {
    busy = 'jpg'; msg = null;
    try {
      const r = await exportStoreCover(bookId, title);
      if (r.canceled) return;
      msg = { kind: 'ok', text: `Portada guardada (${r.widthPx} × ${r.heightPx} px)${r.path ? `: ${r.path}` : ''}.` };
      thumb = await coverThumbnailUrl(bookId);
    } catch (e) {
      msg = { kind: 'error', text: e instanceof Error ? e.message : String(e) };
    } finally { busy = null; }
  }

  async function doPdf() {
    busy = 'pdf'; msg = null;
    try {
      const r = await exportPrintCover(bookId, title, paper);
      if (r.info) info = r.info;
      if (r.canceled) return;
      msg = { kind: 'ok', text: `Cubierta guardada${r.path ? `: ${r.path}` : ''}. Súbela en KDP junto al PDF «Interior para KDP».` };
    } catch (e) {
      msg = { kind: 'error', text: e instanceof Error ? e.message : String(e) };
    } finally { busy = null; }
  }

  const fmt = (mm: number) => `${mm.toFixed(1).replace('.', ',')} mm (${(mm / MM_PER_INCH).toFixed(3).replace('.', ',')} in)`;
  let scale = $derived(info ? Math.min(1, boxW / (info.widthMm * PX)) : 0.5);
</script>

{#if available}
  <section class="cv">
    <h2 class="cv-title">Portadas</h2>

    <div class="cv-grid">
      <div class="cv-card">
        <div class="cv-thumb">
          {#if thumb}<img src={thumb} alt="Portada del libro" />{:else}<span>Sin sección Portada</span>{/if}
        </div>
        <div class="cv-body">
          <h3>Portada para la tienda</h3>
          <p>La sección Portada tal como se ve (imagen y texto) en JPG de 2560 px de alto, el tamaño que recomienda KDP. El EPUB usa esta misma imagen como portada.</p>
          <button class="cv-btn cv-btn--primary" type="button" onclick={() => void doJpg()} disabled={!!busy || !thumb}>
            {busy === 'jpg' ? 'Generando…' : 'Exportar portada (JPG)'}
          </button>
        </div>
      </div>

      <div class="cv-card">
        <div class="cv-body">
          <h3>Cubierta de impresión (KDP)</h3>
          <p>Contraportada, lomo y portada en un PDF con sangrado de 0,125 in. El lomo se calcula con las páginas del interior (sin portada ni contraportada) y el papel.</p>
          <label class="cv-field">
            <span>Papel</span>
            <select value={paper} onchange={(e) => setPaper((e.currentTarget as HTMLSelectElement).value as PrintPaper)} disabled={!!busy}>
              {#each PRINT_PAPERS as p (p.id)}<option value={p.id}>{p.label}</option>{/each}
            </select>
          </label>
          <div class="cv-actions">
            <button class="cv-btn" type="button" onclick={() => { showPreview = !showPreview; if (showPreview) reloadPreview(); }} disabled={!!busy}>
              {showPreview ? 'Ocultar vista previa' : 'Vista previa con guías'}
            </button>
            <button class="cv-btn cv-btn--primary" type="button" onclick={() => void doPdf()} disabled={!!busy}>
              {busy === 'pdf' ? 'Generando…' : 'Exportar cubierta (PDF)'}
            </button>
          </div>
        </div>
      </div>
    </div>

    {#if msg}<div class="cv-msg" class:cv-msg--error={msg.kind === 'error'}>{msg.text}</div>{/if}

    {#if info}
      <dl class="cv-info">
        <dt>Interior</dt><dd>{info.interiorPages} páginas</dd>
        <dt>Lomo</dt><dd>{fmt(info.spineMm)}{info.spineText ? ' · con título y autor' : ' · sin texto'}</dd>
        <dt>Hoja</dt><dd>{fmt(info.widthMm)} × {fmt(info.heightMm)}</dd>
      </dl>
      {#if info.warnings.length}
        <ul class="cv-warn">{#each info.warnings as w}<li>{w}</li>{/each}</ul>
      {/if}
    {/if}

    {#if showPreview}
      <div class="cv-preview" bind:clientWidth={boxW} style="height:{info ? info.heightMm * PX * scale : 360}px">
        {#if previewError}<p class="cv-msg cv-msg--error">{previewError}</p>{/if}
        {#key previewKey}
          <div class="cv-sheet" style="transform:scale({scale});opacity:{info ? 1 : 0}">
            <PrintCoverSheet {bookId} {paper} guides={true} onReady={(d) => {
              if (d.ok) info = d.info; else previewError = d.error;
            }} />
          </div>
        {/key}
        {#if !info && !previewError}<p class="cv-loading">Calculando el lomo (pagina el interior)…</p>{/if}
      </div>
      <p class="cv-legend">
        <span class="lg lg--trim"></span> corte · <span class="lg lg--fold"></span> pliegues del lomo ·
        <span class="lg lg--safe"></span> zona segura (3,2 mm) · <span class="lg lg--bar"></span> código de barras (lo pone KDP)
      </p>
    {/if}
  </section>
{/if}

<style>
  .cv { margin-top: 32px; }
  .cv-title { font-size: 15px; font-weight: 700; margin: 0 0 14px; color: var(--editor-text, #e8e8f4); }
  .cv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
  .cv-card {
    display: flex; gap: 14px; padding: 14px; border-radius: 12px;
    background: var(--editor-surface-panel, rgba(255,255,255,0.03));
    border: 1px solid var(--editor-border, rgba(255,255,255,0.08));
  }
  .cv-thumb { flex: 0 0 96px; height: 140px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.25); border-radius: 6px; overflow: hidden; }
  .cv-thumb img { max-width: 100%; max-height: 100%; box-shadow: 0 3px 10px rgba(0,0,0,0.4); }
  .cv-thumb span { font-size: 11px; opacity: 0.6; text-align: center; padding: 6px; }
  .cv-body { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .cv-body h3 { margin: 0; font-size: 14px; }
  .cv-body p { margin: 0; font-size: 12.5px; line-height: 1.5; color: var(--editor-text-soft, rgba(255,255,255,0.7)); }
  .cv-field { display: flex; align-items: center; gap: 8px; font-size: 13px; }
  .cv-field select { padding: 5px 8px; border-radius: 7px; background: rgba(255,255,255,0.06); color: inherit; border: 1px solid rgba(255,255,255,0.14); }
  .cv-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: auto; }
  .cv-btn { align-self: flex-start; font: 600 12.5px 'Helvetica Neue', Arial, sans-serif; padding: 7px 13px; border-radius: 8px; cursor: pointer; background: rgba(255,255,255,0.08); color: inherit; border: 1px solid rgba(255,255,255,0.12); }
  .cv-btn:disabled { opacity: 0.45; cursor: default; }
  .cv-btn--primary { background: var(--editor-accent, #7ab8e8); color: #0b0b16; border-color: transparent; }
  .cv-msg { margin-top: 12px; padding: 9px 12px; border-radius: 8px; font-size: 13px; background: rgba(111, 211, 160, 0.14); color: #a9ebc8; word-break: break-all; }
  .cv-msg--error { background: rgba(255, 120, 110, 0.14); color: #ffb3ab; }
  .cv-info { display: grid; grid-template-columns: 80px 1fr; gap: 4px 12px; margin: 14px 0 0; font-size: 13px; }
  .cv-info dt { opacity: 0.6; }
  .cv-info dd { margin: 0; }
  .cv-warn { margin: 10px 0 0; padding: 9px 12px 9px 28px; border-radius: 8px; font-size: 12.5px; background: rgba(240, 190, 90, 0.12); color: #f2d39b; }
  .cv-preview { position: relative; margin-top: 14px; overflow: hidden; border-radius: 8px; background: #2a2a38; }
  .cv-sheet { transform-origin: 0 0; width: max-content; background: #fff; }
  .cv-loading { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; margin: 0; font-size: 13px; opacity: 0.7; }
  .cv-legend { font-size: 11.5px; opacity: 0.75; margin: 6px 0 0; }
  .lg { display: inline-block; width: 16px; height: 0; vertical-align: middle; margin-right: 2px; }
  .lg--trim { border-top: 2px dashed #00b7ff; }
  .lg--fold { border-top: 2px dashed #ff2fa8; }
  .lg--safe { border-top: 2px dotted #2fd46b; }
  .lg--bar { height: 9px; background: rgba(255, 220, 40, 0.8); }
</style>
