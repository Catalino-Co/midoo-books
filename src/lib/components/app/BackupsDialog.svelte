<script lang="ts">
  /**
   * BackupsDialog.svelte — ver, crear y restaurar copias de seguridad de la BD.
   * Restaurar es en dos pasos y guarda antes una copia del estado actual.
   */
  import { onMount } from 'svelte';
  import {
    backupKindLabel,
    backupNow,
    formatBackupDate,
    formatBytes,
    listBackups,
    openBackupsFolder,
    restoreBackup,
    type BackupItem,
  } from '$lib/services/backups.service';

  let { onClose }: { onClose: () => void } = $props();

  let items = $state<BackupItem[]>([]);
  let loading = $state(true);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let confirmFile = $state<string | null>(null);

  async function load() {
    loading = true;
    error = null;
    try {
      items = await listBackups();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      loading = false;
    }
  }

  onMount(load);

  async function makeBackup() {
    busy = true;
    error = null;
    notice = null;
    try {
      await backupNow();
      notice = 'Copia creada.';
      await load();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }

  async function doRestore(file: string) {
    busy = true;
    error = null;
    try {
      const r = await restoreBackup(file);
      const media = r.recoveredMedia ? ` y ${r.recoveredMedia} imágenes recuperadas` : '';
      notice = `Copia restaurada (${r.books} ${r.books === 1 ? 'libro' : 'libros'}${media}). Recargando…`;
      // Toda la app vuelve a leer la BD restaurada.
      setTimeout(() => { location.href = '/library'; }, 900);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
      busy = false;
      confirmFile = null;
    }
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && !busy) onClose();
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="bk-overlay" role="presentation" onclick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
  <div class="bk-dialog" role="dialog" aria-modal="true" aria-labelledby="bk-title">
    <header class="bk-head">
      <div>
        <h2 id="bk-title">Copias de seguridad</h2>
        <p class="bk-lead">
          MIDOO guarda una copia cada día que abres la app, antes de actualizarse y antes de eliminar un libro.
          Restaurar sustituye <strong>todos</strong> los libros por los de la copia; antes se guarda una copia del estado actual.
        </p>
      </div>
      <button class="bk-x" type="button" aria-label="Cerrar" onclick={onClose} disabled={busy}>×</button>
    </header>

    {#if error}<div class="bk-alert bk-alert--error">{error}</div>{/if}
    {#if notice}<div class="bk-alert">{notice}</div>{/if}

    <div class="bk-list" aria-busy={loading}>
      {#if loading}
        <p class="bk-empty">Cargando copias…</p>
      {:else if items.length === 0}
        <p class="bk-empty">Todavía no hay copias. Se creará una automáticamente la próxima vez que abras la app, o puedes crearla ahora.</p>
      {:else}
        {#each items as b (b.file)}
          <div class="bk-row" class:bk-row--bad={!b.valid}>
            <div class="bk-info">
              <span class="bk-date">{formatBackupDate(b.createdAt)}</span>
              <span class="bk-meta">
                {backupKindLabel(b.kind)} ·
                {#if b.valid}{b.books} {b.books === 1 ? 'libro' : 'libros'}{:else}<span class="bk-bad">dañada</span>{/if}
                · {formatBytes(b.sizeBytes)}
              </span>
            </div>
            {#if confirmFile === b.file}
              <div class="bk-confirm">
                <span>¿Sustituir tus libros por esta copia?</span>
                <button class="bk-btn" type="button" onclick={() => { confirmFile = null; }} disabled={busy}>Cancelar</button>
                <button class="bk-btn bk-btn--danger" type="button" onclick={() => void doRestore(b.file)} disabled={busy}>
                  {busy ? 'Restaurando…' : 'Sí, restaurar'}
                </button>
              </div>
            {:else}
              <button class="bk-btn" type="button" disabled={!b.valid || busy} onclick={() => { confirmFile = b.file; notice = null; }}>Restaurar</button>
            {/if}
          </div>
        {/each}
      {/if}
    </div>

    <footer class="bk-foot">
      <button class="bk-btn bk-btn--ghost" type="button" onclick={() => void openBackupsFolder()} disabled={busy}>Abrir carpeta</button>
      <button class="bk-btn bk-btn--primary" type="button" onclick={() => void makeBackup()} disabled={busy}>Crear copia ahora</button>
    </footer>
  </div>
</div>

<style>
  .bk-overlay {
    position: fixed; inset: 0; z-index: 1000;
    display: flex; align-items: center; justify-content: center;
    background: rgba(5, 5, 12, 0.66);
    padding: 24px;
  }
  .bk-dialog {
    width: min(640px, 100%); max-height: min(720px, 100%);
    display: flex; flex-direction: column;
    background: var(--editor-surface-panel, #1a1a2e);
    color: var(--editor-text, #e8e8f4);
    border: 1px solid var(--editor-border-strong, rgba(255,255,255,0.1));
    border-radius: 14px;
    box-shadow: var(--editor-shadow-popover, 0 12px 28px rgba(0,0,0,0.45));
    font-family: 'Helvetica Neue', Arial, sans-serif;
  }
  .bk-head { display: flex; gap: 16px; align-items: flex-start; padding: 22px 24px 10px; }
  .bk-head h2 { margin: 0 0 6px; font-size: 18px; }
  .bk-lead { margin: 0; font-size: 13px; line-height: 1.5; color: var(--editor-text-soft, rgba(255,255,255,0.75)); }
  .bk-x { margin-left: auto; background: none; border: 0; color: inherit; font-size: 22px; cursor: pointer; opacity: 0.7; }
  .bk-x:hover { opacity: 1; }
  .bk-alert { margin: 6px 24px; padding: 9px 12px; border-radius: 8px; font-size: 13px; background: rgba(111, 211, 160, 0.14); color: #a9ebc8; }
  .bk-alert--error { background: rgba(255, 120, 110, 0.14); color: #ffb3ab; }
  .bk-list { overflow: auto; padding: 6px 24px; min-height: 120px; }
  .bk-empty { font-size: 13px; color: var(--editor-text-soft, rgba(255,255,255,0.75)); }
  .bk-row {
    display: flex; align-items: center; gap: 12px; flex-wrap: wrap;
    padding: 11px 0; border-bottom: 1px solid var(--editor-border, rgba(255,255,255,0.06));
  }
  .bk-row:last-child { border-bottom: 0; }
  .bk-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
  .bk-date { font-size: 14px; font-weight: 600; }
  .bk-meta { font-size: 12px; color: var(--editor-text-soft, rgba(255,255,255,0.75)); }
  .bk-bad { color: #ffb3ab; }
  .bk-row--bad .bk-date { opacity: 0.6; }
  .bk-confirm { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
  .bk-foot { display: flex; gap: 10px; justify-content: flex-end; padding: 14px 24px 20px; border-top: 1px solid var(--editor-border, rgba(255,255,255,0.06)); }
  .bk-btn {
    font: 600 12.5px 'Helvetica Neue', Arial, sans-serif;
    padding: 7px 13px; border-radius: 8px; cursor: pointer;
    background: rgba(255,255,255,0.08); color: inherit; border: 1px solid rgba(255,255,255,0.12);
  }
  .bk-btn:hover:not(:disabled) { background: rgba(255,255,255,0.14); }
  .bk-btn:disabled { opacity: 0.45; cursor: default; }
  .bk-btn--primary { background: var(--editor-accent, #7ab8e8); color: #0b0b16; border-color: transparent; }
  .bk-btn--primary:hover:not(:disabled) { background: var(--editor-accent-hover, #91c6f0); }
  .bk-btn--danger { background: #c93c3c; border-color: transparent; color: #fff; }
  .bk-btn--danger:hover:not(:disabled) { background: #dc4646; }
  .bk-btn--ghost { background: transparent; }
</style>
