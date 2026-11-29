<script lang="ts">
  /**
   * /export-render/[bookId]/+page.svelte
   *
   * Ruta sin interfaz que el proceso main abre en una ventana oculta y imprime a PDF
   * (exports:renderPdf). Dibuja TODAS las páginas con BookPage.svelte, el mismo
   * componente de la vista previa, así que el PDF es la vista previa.
   *
   * Contrato con el proceso main:
   *   - @page { size: <ancho>mm <alto>mm; margin: 0 } → tamaño real de la hoja
   *     (printToPDF con preferCSSPageSize: true).
   *   - format=print con «Sangrado» > 0: cada hoja crece el sangrado por el corte
   *     exterior, arriba y abajo (convención KDP / IngramSpark para interiores):
   *     ancho + sangrado, alto + 2 × sangrado. El lomo no lleva sangrado.
   *   - window.__exportReady → Promise que resuelve con
   *       { ok: true, pages, widthMm, heightMm }  cuando el layout está pintado,
   *       las fuentes cargadas y TODAS las imágenes decodificadas;
   *       { ok: false, error }                    si algo falla.
   *   - Además se emite el evento 'export-ready' con el mismo detalle.
   *
   * Parámetros:
   *   - interior=1         sin Portada ni Contraportada (interior para KDP: la cubierta va aparte).
   *   - only=cover&px=N    solo la página de la Portada, escalada a N px de alto (para
   *                        capturarla como imagen: portada de la tienda, EPUB, miniatura).
   */
  import { page } from '$app/stores';
  import { tick } from 'svelte';
  import { loadBookLayoutSnapshot, computePaginatedPreviewForBrowser } from '$lib/services/preview-layout.service';
  import { listAssets } from '$lib/services/assets.service';
  import { ensureBookFontsLoaded } from '$lib/services/book-fonts.service';
  import { pageDimensionsMm } from '$lib/core/editorial/document-page-geometry';
  import type { PaginatedBookResult } from '$lib/core/editorial/page-layout-model';
  import type { Asset } from '$lib/core/domain/asset';
  import BookPage from '$lib/components/book/BookPage.svelte';
  import { stripUnusedSoftHyphens } from '$lib/core/editorial/soft-hyphen-cleanup';

  type ReadyDetail =
    | { ok: true; pages: number; widthMm: number; heightMm: number; widthPx?: number; heightPx?: number }
    | { ok: false; error: string };

  let bookId = $derived($page.params.bookId);

  let format = $derived(($page.url.searchParams.get('format') ?? 'screen') === 'print' ? 'print' : 'screen');
  let interior = $derived($page.url.searchParams.get('interior') === '1');
  let onlyCover = $derived($page.url.searchParams.get('only') === 'cover');
  let targetPx = $derived(Math.max(0, Math.min(10000, Number($page.url.searchParams.get('px') ?? 0) || 0)));

  /** Alto de la hoja en px CSS (96 ppp) → escala para llegar a `targetPx`. */
  function coverScale(l: PaginatedBookResult): number {
    const { heightMm } = pageDimensionsMm(l.layoutSettings);
    return targetPx > 0 ? targetPx / (heightMm * 96 / 25.4) : 1;
  }

  let layout    = $state<PaginatedBookResult | null>(null);
  let assets    = $state<Asset[]>([]);
  let loadError = $state<string | null>(null);

  // Señal para el proceso main: se crea de forma síncrona para que exista cuando
  // executeJavaScript('window.__exportReady') se evalúe tras loadURL().
  let resolveReady: ((d: ReadyDetail) => void) | null = null;
  if (typeof window !== 'undefined') {
    (window as any).__exportReady = new Promise<ReadyDetail>(res => { resolveReady = res; });
  }

  function signal(detail: ReadyDetail) {
    if (!resolveReady) return;
    resolveReady(detail);
    resolveReady = null;
    document.dispatchEvent(new CustomEvent('export-ready', { detail }));
  }

  /** Espera a que todas las <img> de la página estén cargadas y decodificadas. */
  async function waitForImages(): Promise<string[]> {
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>('.export-root img'));
    const failed: string[] = [];
    await Promise.all(imgs.map(async img => {
      try {
        if (!img.complete) {
          await new Promise<void>((res, rej) => {
            img.addEventListener('load', () => res(), { once: true });
            img.addEventListener('error', () => rej(new Error('error')), { once: true });
          });
        }
        if (img.naturalWidth === 0) throw new Error('vacía');
        await img.decode().catch(() => undefined);
      } catch {
        failed.push(img.currentSrc || img.src);
      }
    }));
    return failed;
  }

  async function load(id: string) {
    try {
      assets = await listAssets(id);
      await ensureBookFontsLoaded(id, assets);
      const full = await loadBookLayoutSnapshot(id);
      const snap = onlyCover
        ? { ...full, sections: full.sections.filter(s => s.sectionType === 'COVER').slice(0, 1) }
        : interior
          ? { ...full, sections: full.sections.filter(s => s.sectionType !== 'COVER' && s.sectionType !== 'BACK_COVER') }
          : full;
      layout = await computePaginatedPreviewForBrowser(snap);

      await tick();
      const failed = await waitForImages();
      if (failed.length) console.warn('[export-render] Imágenes que no cargaron:', failed);
      await document.fonts.ready;
      // Dos frames para asegurar que el último layout está pintado.
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));

      // Guiones blandos que no partieron línea: fuera de la capa de texto del PDF
      // (búsqueda y copiar/pegar). No cambia la maqueta: ver soft-hyphen-cleanup.ts.
      const root = document.querySelector('.export-root');
      if (root && layout.layoutSettings.hyphenate) {
        const t0 = performance.now();
        const removed = stripUnusedSoftHyphens(root);
        // Diagnóstico (pruebas de escala): cuántos se quitaron y cuánto tardó.
        (window as any).__softHyphenCleanup = { removed, ms: Math.round(performance.now() - t0) };
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      }

      const sheet = sheetMm(layout);
      if (onlyCover) {
        const k = coverScale(layout);
        const mm = pageDimensionsMm(layout.layoutSettings);
        signal({
          ok: true, pages: Math.min(1, layout.pages.length), widthMm: mm.widthMm, heightMm: mm.heightMm,
          widthPx: Math.round(mm.widthMm * 96 / 25.4 * k), heightPx: Math.round(mm.heightMm * 96 / 25.4 * k),
        });
        return;
      }
      signal({ ok: true, pages: layout.pages.length, widthMm: sheet.widthMm, heightMm: sheet.heightMm });
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
      signal({ ok: false, error: loadError });
    }
  }

  $effect(() => { if (bookId) void load(bookId); });

  /** Sangrado de imprenta efectivo (solo PDF de impresión; nunca en la captura de portada). */
  function bleedFor(l: PaginatedBookResult): number {
    return format === 'print' && !onlyCover ? Math.max(0, l.layoutSettings.bleedMm ?? 0) : 0;
  }

  /** Tamaño de cada hoja del PDF (recorte + sangrado). */
  function sheetMm(l: PaginatedBookResult): { widthMm: number; heightMm: number; bleedMm: number } {
    const { widthMm, heightMm } = pageDimensionsMm(l.layoutSettings);
    const b = bleedFor(l);
    return { widthMm: widthMm + b, heightMm: heightMm + b * 2, bleedMm: b };
  }
</script>

<svelte:head>
  <title>Export render</title>
  {#if layout}
    {@const dims = sheetMm(layout)}
    {@html `<style>@page{size:${dims.widthMm}mm ${dims.heightMm}mm;margin:0}</style>`}
  {/if}
</svelte:head>

{#if loadError}
  <div class="msg msg--error">Error: {loadError}</div>
{:else if !layout}
  <div class="msg">Cargando…</div>
{:else if onlyCover}
  <!-- Captura de portada: una sola página escalada (transform, no zoom: el zoom de
       Chromium es por origen y afectaría a la ventana principal). -->
  {@const mm = pageDimensionsMm(layout.layoutSettings)}
  {@const k = coverScale(layout)}
  <div class="export-root cover-shot" style="width:{Math.round(mm.widthMm * 96 / 25.4 * k)}px;height:{Math.round(mm.heightMm * 96 / 25.4 * k)}px">
    {#if layout.pages[0]}
      <div style="width:{mm.widthMm}mm;height:{mm.heightMm}mm;transform:scale({k});transform-origin:0 0">
        <BookPage {bookId} {layout} page={layout.pages[0]} {assets} mode="print" bleedMm={0} />
      </div>
    {/if}
  </div>
{:else}
  {@const sheet = sheetMm(layout)}
  <div class="export-root">
    {#each layout.pages as pg (pg.internalIndex)}
      <div class="export-page" style="width:{sheet.widthMm}mm;height:{sheet.heightMm}mm">
        <!-- La hoja recortada se desplaza el sangrado: arriba siempre, a la izquierda solo en verso. -->
        <div
          class="export-trim"
          style="top:{sheet.bleedMm}mm;left:{pg.side === 'left' ? sheet.bleedMm : 0}mm"
        >
          <BookPage {bookId} {layout} page={pg} {assets} mode="print" bleedMm={sheet.bleedMm} />
        </div>
      </div>
    {/each}
  </div>
{/if}

<style>
  :global(html),
  :global(body) {
    margin: 0 !important;
    padding: 0 !important;
    background: #ffffff !important;
    color: #111111 !important;
  }

  .export-root {
    background: #ffffff;
  }

  /* Una hoja por página impresa. BookPage ya mide exactamente el tamaño de la hoja. */
  .export-page {
    position: relative;
    overflow: hidden;
    break-after: page;
    page-break-after: always;
    break-inside: avoid;
  }
  .export-trim {
    position: absolute;
  }
  /* Captura por teselas (covers.handlers.ts): la portada fija arriba a la izquierda y
     el main la desplaza con transform; sin barras de desplazamiento. */
  .cover-shot {
    position: fixed;
    left: 0;
    top: 0;
    overflow: hidden;
  }
  :global(html:has(.cover-shot)),
  :global(body:has(.cover-shot)) {
    overflow: hidden !important;
  }
  .export-page:last-child {
    break-after: auto;
    page-break-after: auto;
  }

  .msg {
    padding: 20px;
    color: #555;
    font-family: sans-serif;
  }
  .msg--error { color: #900; }
</style>
