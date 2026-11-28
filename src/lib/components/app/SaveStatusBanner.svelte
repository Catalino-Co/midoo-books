<script lang="ts">
  /**
   * SaveStatusBanner.svelte — aviso global si los cambios no se pueden escribir en
   * disco (disco lleno, carpeta de solo lectura…). El proceso principal reintenta
   * solo; el aviso desaparece cuando vuelve a guardar.
   */
  import { onMount } from 'svelte';
  import { subscribeSaveStatus, type SaveStatus } from '$lib/services/backups.service';

  let status = $state<SaveStatus | null>(null);
  let recovered = $state(false);
  let hideTimer: ReturnType<typeof setTimeout> | null = null;

  onMount(() => subscribeSaveStatus(s => {
    const wasError = status?.state === 'error';
    status = s;
    if (wasError && s.state === 'saved') {
      recovered = true;
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { recovered = false; }, 3500);
    }
  }));
</script>

{#if status?.state === 'error'}
  <div class="ss ss--error" role="alert">
    <strong>No se pudieron guardar los últimos cambios en disco.</strong>
    <span>MIDOO lo reintenta cada pocos segundos; no cierres la app. Comprueba que hay espacio libre.</span>
    {#if status.error}<span class="ss-detail" title={status.error}>Detalle: {status.error}</span>{/if}
  </div>
{:else if recovered}
  <div class="ss ss--ok" role="status">Cambios guardados de nuevo.</div>
{/if}

<style>
  .ss {
    position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 2000;
    display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline;
    max-width: min(720px, calc(100vw - 32px));
    padding: 11px 16px; border-radius: 10px;
    font: 13px/1.4 'Helvetica Neue', Arial, sans-serif;
    box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
  }
  .ss--error { background: #4a1714; color: #ffd9d4; border: 1px solid #a23a33; }
  .ss--ok { background: #123326; color: #c4f0da; border: 1px solid #2f7a55; }
  .ss-detail { font-size: 11.5px; opacity: 0.75; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 100%; }
</style>
