<script lang="ts">
  /**
   * PrintCoverSheet.svelte — cubierta de impresión para KDP (tapa blanda):
   * contraportada + lomo + portada en una sola hoja con sangrado de 0,125 in.
   *
   * La portada y la contraportada son las secciones Portada y Contraportada pintadas con
   * BookPage (lo mismo que el PDF); el lomo sale de las páginas del interior (sin
   * portada ni contraportada) y del papel (print-cover.ts).
   *
   * Lo usan /cover-render (PDF, sin guías) y Exportar → Portadas (vista previa con guías,
   * escalada). Al terminar llama a onReady con las medidas y los avisos.
   */
  import { tick } from 'svelte';
  import { loadBookLayoutSnapshot, computePaginatedPreviewForBrowser } from '$lib/services/preview-layout.service';
  import { listAssets } from '$lib/services/assets.service';
  import { getBook } from '$lib/services/books.service';
  import { ensureBookFontsLoaded } from '$lib/services/book-fonts.service';
  import { pageDimensionsMm } from '$lib/core/editorial/document-page-geometry';
  import type { PaginatedBookResult, RenderedPage } from '$lib/core/editorial/page-layout-model';
  import type { Asset } from '$lib/core/domain/asset';
  import BookPage from '$lib/components/book/BookPage.svelte';
  import { parseSectionDecoration } from '$lib/core/editorial/page-decoration';
  import {
    COVER_SAFE_MM, MIN_PAGES, contrastText, inset, printCoverGeometry, rectInside, rectsOverlap,
    type PrintCoverGeometry, type PrintPaper, type Rect,
  } from '$lib/core/editorial/print-cover';

  let { bookId, paper = 'white', guides = false, onReady }: {
    bookId: string;
    paper?: PrintPaper;
    guides?: boolean;
    onReady?: (detail: { ok: true; geometry: PrintCoverGeometry; info: PrintCoverInfo } | { ok: false; error: string }) => void;
  } = $props();

  let covers = $state<PaginatedBookResult | null>(null);
  let front = $state<RenderedPage | null>(null);
  let back = $state<RenderedPage | null>(null);
  let geo = $state<PrintCoverGeometry | null>(null);
  let assets = $state<Asset[]>([]);
  let title = $state('');
  let author = $state('');
  let spineColor = $state('#FFFFFF');
  let loadError = $state<string | null>(null);

  let rootEl = $state<HTMLDivElement | null>(null);

  /** Color medio del borde izquierdo de la imagen de portada (el que toca el lomo). */
  async function edgeColor(shown: HTMLImageElement | null): Promise<string | null> {
    if (!shown || !shown.naturalWidth) return null;
    try {
      // Copia con CORS (midoo-media:// responde con Access-Control-Allow-Origin): sin
      // ella el canvas queda «contaminado» y no se pueden leer los píxeles.
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.src = shown.currentSrc || shown.src;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = 8; c.height = 64;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      // Franja del 4 % izquierdo de la imagen, reducida.
      const w = img.naturalWidth || shown.naturalWidth;
      const h = img.naturalHeight || shown.naturalHeight;
      ctx.drawImage(img, 0, 0, Math.max(1, w * 0.04), h, 0, 0, 8, 64);
      const d = ctx.getImageData(0, 0, 8, 64).data;
      let r = 0, g = 0, b = 0;
      for (let i = 0; i < d.length; i += 4) { r += d[i]!; g += d[i + 1]!; b += d[i + 2]!; }
      const n = d.length / 4;
      const hx = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
      return `#${hx(r)}${hx(g)}${hx(b)}`;
    } catch {
      return null; // imagen de otro origen o sin decodificar
    }
  }

  async function waitImages(): Promise<void> {
    const imgs = Array.from(rootEl?.querySelectorAll<HTMLImageElement>('img') ?? []);
    await Promise.all(imgs.map(img => img.complete ? img.decode().catch(() => undefined)
      : new Promise<void>(r => { img.addEventListener('load', () => r(), { once: true }); img.addEventListener('error', () => r(), { once: true }); })));
  }

  /** Rectángulo de un elemento en mm de la hoja (vale aunque la hoja esté escalada). */
  function mmRect(el: Element, root: Element, sheetWidthMm: number): Rect {
    const a = el.getBoundingClientRect();
    const o = root.getBoundingClientRect();
    const k = sheetWidthMm / Math.max(1, o.width);
    return { x: (a.left - o.left) * k, y: (a.top - o.top) * k, w: a.width * k, h: a.height * k };
  }

  /** Unión de los rectángulos de los nodos de texto e imágenes de un bloque (la tinta). */
  function inkBox(el: Element): DOMRect | null {
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    const add = (q: DOMRect) => { if (q.width && q.height) { l = Math.min(l, q.left); t = Math.min(t, q.top); r = Math.max(r, q.right); b = Math.max(b, q.bottom); } };
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent?.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(n);
      for (const q of range.getClientRects()) add(q);
    }
    for (const img of el.querySelectorAll('img')) add(img.getBoundingClientRect());
    return l === Infinity ? null : new DOMRect(l, t, r - l, b - t);
  }

  function checks(g: PrintCoverGeometry): string[] {
    const out: string[] = [];
    const root = rootEl;
    if (!root) return out;
    if (g.pages < MIN_PAGES) out.push(`El interior tiene ${g.pages} páginas; KDP pide al menos ${MIN_PAGES}.`);
    if (!g.spineFontPt) out.push(g.pages < 80
      ? 'Con menos de 80 páginas KDP no permite texto en el lomo: el lomo va sin texto.'
      : 'El lomo es demasiado estrecho para texto de 7 pt o más: va sin texto.');
    const panels: [string, Rect, string][] = [['contraportada', g.back, '.cover-back'], ['portada', g.front, '.cover-front']];
    for (const [name, panel, sel] of panels) {
      const safe = inset(panel, COVER_SAFE_MM);
      const texts = root.querySelectorAll(`${sel} .bp-box .bp-block`);
      let outside = 0;
      let onBarcode = 0;
      for (const t of texts) {
        if (!t.textContent?.trim() && !t.querySelector('img')) continue;
        // Lo que de verdad ocupa el texto (no el ancho entero del bloque).
        const box = inkBox(t);
        if (!box) continue;
        const r = mmRect({ getBoundingClientRect: () => box } as Element, root, g.width);
        if (!rectInside(r, safe)) outside++;
        if (name === 'contraportada' && rectsOverlap(r, g.barcode)) onBarcode++;
      }
      if (outside) out.push(`${outside} bloque(s) de la ${name} quedan a menos de 3,2 mm del corte: pueden cortarse.`);
      if (onBarcode) out.push(`${onBarcode} bloque(s) de la contraportada pisan la zona del código de barras (abajo, junto al lomo): KDP rechaza la cubierta.`);
    }
    // Resolución de las imágenes a sangre (portada y contraportada)
    for (const img of root.querySelectorAll<HTMLImageElement>('.cover-panel img')) {
      if (!img.naturalWidth) continue;
      const r = mmRect(img, root, g.width);
      const ppi = img.naturalWidth / (r.w / 25.4);
      if (ppi < 300 && !img.currentSrc.endsWith('.svg')) out.push(`Una imagen de la cubierta queda a ${Math.round(ppi)} ppp impresa (KDP pide 300).`);
    }
    return out;
  }

  async function load(id: string) {
    try {
      assets = await listAssets(id);
      await ensureBookFontsLoaded(id, assets);
      const book = await getBook(id);
      title = book?.title ?? '';
      author = book?.authorName ?? '';
      const full = await loadBookLayoutSnapshot(id);
      // Interior (para el lomo) y portadas por separado.
      const interior = await computePaginatedPreviewForBrowser({
        ...full, sections: full.sections.filter(s => s.sectionType !== 'COVER' && s.sectionType !== 'BACK_COVER'),
      });
      const pick = (t: string) => full.sections.filter(s => s.sectionType === t).slice(0, 1);
      covers = await computePaginatedPreviewForBrowser({ ...full, sections: [...pick('COVER'), ...pick('BACK_COVER')] });
      front = covers.pages.find(p => p.primarySectionType === 'COVER') ?? null;
      back = covers.pages.find(p => p.primarySectionType === 'BACK_COVER') ?? null;
      const { widthMm, heightMm } = pageDimensionsMm(full.layoutSettings);
      geo = printCoverGeometry(widthMm, heightMm, interior.pages.length, paper);

      await tick();
      await waitImages();
      spineColor = (await edgeColor(rootEl?.querySelector<HTMLImageElement>('.cover-front img') ?? null)) ?? '#FFFFFF';
      await document.fonts.ready;
      await tick();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const warnings = checks(geo);
      if (!front) warnings.unshift('El libro no tiene sección Portada: la portada sale en blanco.');
      if (!back) warnings.push('Sin sección Contraportada: la contraportada sale del color del lomo (KDP pondrá el código de barras).');
      else if (!rootEl?.querySelector('.cover-back img') && contrastText(spineColor) === '#FFFFFF'
        && parseSectionDecoration({ settingsJson: back.primarySectionSettingsJson ?? null }).textTone !== 'light') {
        warnings.push('La contraportada no tiene imagen y su fondo (el color del lomo) es oscuro: activa «Texto claro» en la sección para que se lea.');
      }
      onReady?.({
        ok: true, geometry: geo,
        info: { interiorPages: geo.pages, spineMm: geo.spine, widthMm: geo.width, heightMm: geo.height, spineText: geo.spineFontPt > 0, warnings },
      });
    } catch (e) {
      loadError = e instanceof Error ? e.message : String(e);
      onReady?.({ ok: false, error: loadError });
    }
  }

  $effect(() => { if (bookId) { void paper; void load(bookId); } });

  let spineInk = $derived(contrastText(spineColor));
</script>

{#if loadError}
  <div class="msg msg--error">Error: {loadError}</div>
{:else if !geo || !covers}
  <div class="msg">Calculando la cubierta…</div>
{:else}
  {@const g = geo}
  <div class="cover-root" bind:this={rootEl} style="width:{g.width}mm;height:{g.height}mm;background:{spineColor}">
    <!-- Contraportada: página izquierda (sangrado por la izquierda, arriba y abajo) -->
    <div class="cover-panel cover-back" style="left:0;top:0;width:{g.trimW + g.bleed}mm;height:{g.height}mm">
      {#if back}
        <div class="cover-trim" style="top:{g.bleed}mm;left:{g.bleed}mm">
          <BookPage {bookId} layout={covers} page={{ ...back, side: 'left' }} {assets} mode="print" bleedMm={g.bleed} />
        </div>
      {/if}
    </div>

    <!-- Lomo -->
    <div class="cover-spine" style="left:{g.spineRect.x}mm;top:0;width:{g.spine}mm;height:{g.height}mm;background:{spineColor};color:{spineInk}">
      {#if g.spineFontPt}
        <div class="spine-text" style="font-size:{g.spineFontPt}pt;font-family:{(covers.layoutSettings.headingFontFamily || covers.layoutSettings.bodyFontFamily || 'serif').replace(/"/g, "'")}">
          <span class="spine-title">{title}</span>{#if author}<span class="spine-author">{author}</span>{/if}
        </div>
      {/if}
    </div>

    <!-- Portada: página derecha (sangrado por la derecha, arriba y abajo) -->
    <div class="cover-panel cover-front" style="left:{g.front.x}mm;top:0;width:{g.trimW + g.bleed}mm;height:{g.height}mm">
      {#if front}
        <div class="cover-trim" style="top:{g.bleed}mm;left:0">
          <BookPage {bookId} layout={covers} page={{ ...front, side: 'right' }} {assets} mode="print" bleedMm={g.bleed} />
        </div>
      {/if}
    </div>

    {#if guides}
      <!-- Guías de la vista previa (no van en el PDF) -->
      <div class="guide guide--trim" style="left:{g.bleed}mm;top:{g.bleed}mm;width:{g.width - 2 * g.bleed}mm;height:{g.trimH}mm"></div>
      <div class="guide guide--fold" style="left:{g.spineRect.x}mm;top:0;height:{g.height}mm"></div>
      <div class="guide guide--fold" style="left:{g.front.x}mm;top:0;height:{g.height}mm"></div>
      {#each [g.back, g.front] as panel}
        {@const s = inset(panel, COVER_SAFE_MM)}
        <div class="guide guide--safe" style="left:{s.x}mm;top:{s.y}mm;width:{s.w}mm;height:{s.h}mm"></div>
      {/each}
      <div class="guide guide--barcode" style="left:{g.barcode.x}mm;top:{g.barcode.y}mm;width:{g.barcode.w}mm;height:{g.barcode.h}mm">
        <span>Código de barras (KDP)</span>
      </div>
    {/if}
  </div>
{/if}

<style>
  .cover-root { position: relative; overflow: hidden; }
  .cover-panel { position: absolute; overflow: hidden; }
  /* La contraportada sin imagen toma el color del lomo (fondo continuo). */
  .cover-back :global(.bp-page) { background: transparent; }
  .cover-trim { position: absolute; }
  .cover-spine {
    position: absolute;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  /* Texto del lomo de arriba abajo (convención de KDP para idiomas de izquierda a derecha). */
  .spine-text {
    writing-mode: vertical-rl;
    white-space: nowrap;
    display: flex;
    gap: 1.6em;
    align-items: center;
    line-height: 1.15;
    letter-spacing: 0.04em;
  }
  .spine-title { font-weight: 700; }
  .spine-author { opacity: 0.85; }
  .guide { position: absolute; pointer-events: none; box-sizing: border-box; }
  .guide--trim { border: 0.3mm dashed #00b7ff; }
  .guide--fold { width: 0; border-left: 0.3mm dashed #ff2fa8; }
  .guide--safe { border: 0.25mm dotted #2fd46b; }
  .guide--barcode {
    background: rgba(255, 220, 40, 0.75);
    border: 0.3mm solid #b58a00;
    display: flex; align-items: center; justify-content: center;
    font: 600 2.6mm/1.2 sans-serif; color: #5b4500; text-align: center;
  }
  .msg { padding: 20px; font-family: sans-serif; color: #555; }
  .msg--error { color: #900; }
</style>
