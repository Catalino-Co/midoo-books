<script lang="ts">
  /**
   * /cover-render/[bookId] — cubierta de impresión para KDP en una hoja (para el PDF).
   * El contenido es PrintCoverSheet.svelte (el mismo que la vista previa de Exportar).
   *
   * Parámetros: paper=white|cream|color-standard|color-premium · guides=1 (solo para
   * depurar: el PDF nunca lleva guías).
   *
   * Contrato con el main (igual que /export-render): @page con el tamaño de la hoja y
   * window.__exportReady → { ok, pages: 1, widthMm, heightMm, info }.
   */
  import { page } from '$app/stores';
  import PrintCoverSheet from '$lib/components/book/PrintCoverSheet.svelte';
  import type { PrintPaper } from '$lib/core/editorial/print-cover';

  let bookId = $derived($page.params.bookId);
  let paper = $derived<PrintPaper>((['white', 'cream', 'color-standard', 'color-premium'] as const)
    .find(p => p === $page.url.searchParams.get('paper')) ?? 'white');
  let guides = $derived($page.url.searchParams.get('guides') === '1');
  let sheet = $state<{ w: number; h: number } | null>(null);

  let resolveReady: ((d: unknown) => void) | null = null;
  if (typeof window !== 'undefined') {
    (window as any).__exportReady = new Promise(res => { resolveReady = res; });
  }
  function signal(detail: unknown) {
    resolveReady?.(detail);
    resolveReady = null;
    document.dispatchEvent(new CustomEvent('export-ready', { detail }));
  }
</script>

<svelte:head>
  <title>Cubierta</title>
  {#if sheet}
    {@html `<style>@page{size:${sheet.w}mm ${sheet.h}mm;margin:0}</style>`}
  {/if}
</svelte:head>

{#if bookId}
  <PrintCoverSheet {bookId} {paper} {guides} onReady={(d) => {
    if (d.ok) {
      sheet = { w: d.geometry.width, h: d.geometry.height };
      // Un fotograma para que el @page nuevo se aplique antes de imprimir.
      requestAnimationFrame(() => signal({ ok: true, pages: 1, widthMm: d.geometry.width, heightMm: d.geometry.height, info: d.info }));
    } else {
      signal(d);
    }
  }} />
{/if}

<style>
  :global(html), :global(body) { margin: 0 !important; padding: 0 !important; background: #fff !important; }
</style>
