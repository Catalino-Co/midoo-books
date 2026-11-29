<!--
  ColorField — selector de color con muestra, código y paleta rápida.

  - value: color actual, o null = sin color propio (se hereda `inheritedColor`).
  - onchange: se llama al confirmar (soltar el selector, escribir un código válido,
    elegir de la paleta o quitar). oninput (opcional) recibe los valores intermedios
    mientras se arrastra el selector, para una vista previa en vivo.
  Admite #RGB, #RRGGBB, rgb()/hsl() y nombres CSS (color-value.ts).
-->
<script lang="ts">
  import { colorToPickerHex, normalizeColorValue } from '$lib/core/editorial/color-value';

  interface Props {
    id: string;
    value: string | null;
    /** Color que se ve cuando value es null (p. ej. el del estilo). */
    inheritedColor?: string | null;
    /** Texto bajo el campo cuando value es null. */
    inheritedLabel?: string;
    palette?: string[];
    clearLabel?: string;
    onchange: (color: string | null) => void;
    oninput?: (color: string) => void;
  }

  let {
    id,
    value,
    inheritedColor = null,
    inheritedLabel = 'Sin color propio',
    palette = [],
    clearLabel = 'Quitar',
    onchange,
    oninput,
  }: Props = $props();

  // Texto del campo: sigue a `value` salvo mientras el usuario escribe.
  let draft = $state('');
  let editing = $state(false);
  let invalid = $state(false);

  $effect(() => {
    if (!editing) {
      draft = value ?? '';
      invalid = false;
    }
  });

  let shown = $derived(value ?? inheritedColor ?? null);
  let pickerHex = $derived(colorToPickerHex(shown) ?? '#000000');

  function isSupported(c: string): boolean {
    return typeof CSS === 'undefined' || !CSS.supports || CSS.supports('color', c);
  }

  function commitText() {
    const raw = draft.trim();
    if (!raw) {
      invalid = false;
      if (value !== null) onchange(null);
      return;
    }
    const n = normalizeColorValue(raw);
    if (!n || !isSupported(n)) {
      invalid = true;
      return;
    }
    invalid = false;
    if (n !== value) onchange(n);
  }
</script>

<div class="cf">
  <div class="cf__row">
    <label class="cf__swatch" class:cf__swatch--inherited={value === null} title="Elegir color">
      <span class="cf__swatch-fill" style:background={shown ?? 'transparent'}></span>
      <input
        type="color"
        class="cf__native"
        value={pickerHex}
        aria-label="Elegir color"
        oninput={(e) => {
          const c = normalizeColorValue((e.currentTarget as HTMLInputElement).value);
          if (c) { draft = c; oninput?.(c); }
        }}
        onchange={(e) => {
          const c = normalizeColorValue((e.currentTarget as HTMLInputElement).value);
          if (c) onchange(c);
        }}
      />
    </label>

    <input
      {id}
      class="cf__text"
      class:cf__text--invalid={invalid}
      type="text"
      spellcheck="false"
      autocomplete="off"
      placeholder={inheritedColor ?? '#1A1A22'}
      bind:value={draft}
      onfocus={() => (editing = true)}
      oninput={() => {
        const n = normalizeColorValue(draft);
        invalid = draft.trim() !== '' && (!n || !isSupported(n));
        if (n && !invalid) oninput?.(n);
      }}
      onblur={() => { editing = false; commitText(); }}
      onkeydown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitText(); }
        if (e.key === 'Escape') { draft = value ?? ''; invalid = false; (e.currentTarget as HTMLInputElement).blur(); }
      }}
    />

    {#if value !== null}
      <button type="button" class="cf__clear" onclick={() => { draft = ''; onchange(null); }}>{clearLabel}</button>
    {/if}
  </div>

  {#if invalid}
    <p class="cf__hint cf__hint--error">Código no válido. Usa #RRGGBB (por ejemplo #E08A3C).</p>
  {:else if value === null}
    <p class="cf__hint">{inheritedLabel}</p>
  {/if}

  {#if palette.length > 0}
    <div class="cf__palette" role="list" aria-label="Colores usados en el libro">
      {#each palette as c (c)}
        <button
          type="button"
          role="listitem"
          class="cf__chip"
          class:cf__chip--active={value === c}
          style:background={c}
          title={c}
          aria-label={`Usar ${c}`}
          onclick={() => onchange(c)}
        ></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .cf { display: flex; flex-direction: column; gap: 6px; }
  .cf__row { display: flex; align-items: center; gap: 8px; }

  .cf__swatch {
    position: relative;
    flex-shrink: 0;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.18);
    overflow: hidden;
    cursor: pointer;
    /* Damero: se ve cuando el color es transparente o no hay color. */
    background:
      conic-gradient(rgba(255,255,255,0.12) 25%, transparent 0 50%, rgba(255,255,255,0.12) 0 75%, transparent 0)
      0 0 / 10px 10px;
  }
  .cf__swatch--inherited { border-style: dashed; }
  .cf__swatch-fill { position: absolute; inset: 0; }
  .cf__swatch--inherited .cf__swatch-fill { opacity: 0.55; }
  .cf__native {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    opacity: 0;
    cursor: pointer;
    border: 0;
    padding: 0;
  }
  .cf__swatch:focus-within { outline: 2px solid rgba(122, 184, 232, 0.7); outline-offset: 2px; }

  .cf__text {
    flex: 1;
    min-width: 0;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: rgba(255, 255, 255, 0.04);
    color: rgba(255, 255, 255, 0.92);
    font: 12px/1 'JetBrains Mono', ui-monospace, Menlo, Consolas, monospace;
    letter-spacing: 0.02em;
  }
  .cf__text:focus { outline: none; border-color: rgba(122, 184, 232, 0.6); }
  .cf__text--invalid { border-color: rgba(220, 80, 80, 0.7); }

  .cf__clear {
    flex-shrink: 0;
    height: 32px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.12);
    background: transparent;
    color: rgba(255, 255, 255, 0.7);
    font-size: 12px;
    cursor: pointer;
  }
  .cf__clear:hover { background: rgba(255, 255, 255, 0.06); color: #fff; }

  .cf__hint { margin: 0; font-size: 11px; line-height: 1.4; color: rgba(255, 255, 255, 0.45); }
  .cf__hint--error { color: #ffb9b9; }

  .cf__palette { display: flex; flex-wrap: wrap; gap: 6px; }
  .cf__chip {
    width: 20px;
    height: 20px;
    border-radius: 50%;
    border: 1px solid rgba(255, 255, 255, 0.25);
    padding: 0;
    cursor: pointer;
  }
  .cf__chip:hover { transform: scale(1.12); }
  .cf__chip--active { outline: 2px solid rgba(122, 184, 232, 0.9); outline-offset: 2px; }
</style>
