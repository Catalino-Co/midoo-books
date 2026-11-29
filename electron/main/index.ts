/**
 * electron/main/index.ts
 *
 * Proceso principal de Electron (main process).
 *
 * Responsabilidades de este archivo:
 *   1. Crear la ventana principal de la aplicación
 *   2. Inicializar la base de datos antes de mostrar la UI
 *   3. Registrar los handlers IPC
 *   4. Gestionar el ciclo de vida de la app (arranque, foco, cierre)
 *
 * Lo que NO hace este archivo:
 *   - Lógica editorial (layouts, parsing, TOC) → src/lib/core/
 *   - Acceso directo a la BD → electron/database/
 *   - Lógica de negocio → src/lib/core/
 */

import { app, BrowserWindow, dialog, protocol, shell } from 'electron';
import { join } from 'path';
import {
  closeDatabase,
  DatabaseOpenError,
  databaseFilePath,
  onSaveStatus,
  openDatabase,
  recoverMissingMediaAfterRecovery,
  replaceDamagedDatabaseWithLatestBackup,
  userDataDir,
} from '../database/connection';
import { registerAllHandlers } from '../ipc/index';
import { registerMidooMediaProtocol } from './register-media-protocol';
import { APP_SCHEME_PRIVILEGES, registerAppProtocol } from './app-protocol';
import { DEV_URL, devServerReachable, forceBuildUi, loadsUiFromBuild, staticBuildDate, uiUrl } from './ui-origin';

// registerSchemesAsPrivileged solo puede llamarse UNA vez y antes de app.ready:
// todos los esquemas propios deben declararse aquí.
protocol.registerSchemesAsPrivileged([
  APP_SCHEME_PRIVILEGES,
  {
    scheme:     'midoo-media',
    privileges: {
      standard:         true,
      secure:           true,
      supportFetchAPI:  true,
      corsEnabled:      true,
    },
  },
]);

// Modo de carga de la UI (ver ui-origin.ts):
//   - Desarrollo (sin empaquetar): servidor de Vite en DEV_URL.
//   - Producción (empaquetada) o MIDOO_LOAD_BUILD=1: build estático vía app://midoo/.
//     MIDOO_LOAD_BUILD=1 permite probar el build sin empaquetar (`npm run start:build`).
//   - Desarrollo sin Vite (`npm run dev:electron` solo): se usa el build estático si
//     existe; si no, una página con instrucciones que se reconecta sola cuando Vite arranca.
let isDev = !loadsUiFromBuild();
/** Desarrollo sin Vite ni build: la ventana espera al servidor. */
let waitingForDevServer = false;
/** Título de la ventana (en desarrollo indica de dónde sale la UI). */
let windowTitle = 'MIDOO Books';

let mainWindow: BrowserWindow | null = null;

function formatBuildDate(d: Date): string {
  return d.toLocaleString('es', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Página local mientras no hay servidor de Vite ni build estático. */
function waitingPageUrl(): string {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>MIDOO Books</title>
<style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#1a1a2e;color:#e6e6f0;font:15px/1.6 -apple-system,system-ui,sans-serif}
main{max-width:560px;padding:32px}h1{font-size:20px;margin:0 0 12px}code{background:#2a2a44;padding:2px 6px;border-radius:4px}
p.small{opacity:.7;font-size:13px}</style></head><body><main>
<h1>Esperando la interfaz de desarrollo…</h1>
<p>La app de escritorio en modo desarrollo carga la interfaz desde Vite (<code>${DEV_URL}</code>), que no está en marcha.</p>
<p>Abre otra terminal y ejecuta <code>npm run dev:web</code>; esta ventana se conectará sola.<br>
O cierra la app y usa <code>npm run dev</code> (arranca las dos cosas).</p>
<p class="small">Para probar la app sin Vite: <code>npm run start:build</code>.</p>
</main></body></html>`;
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

/** Reintenta el servidor de Vite cada 2 s y carga la UI cuando responde. */
function pollDevServer(): void {
  const timer = setInterval(async () => {
    if (!mainWindow) { clearInterval(timer); return; }
    if (await devServerReachable(1000)) {
      clearInterval(timer);
      waitingForDevServer = false;
      console.log(`[Main] Vite respondió; cargando ${DEV_URL}`);
      void mainWindow.loadURL(DEV_URL);
      mainWindow.webContents.openDevTools({ mode: 'detach' });
    }
  }, 2000);
}

// ─── Creación de ventana ────────────────────────────────────────────────────

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1024,
    minHeight: 600,
    title: windowTitle,
    // Color de fondo igual al de la app para evitar flash blanco al cargar
    backgroundColor: '#1a1a2e',
    show: false, // Se muestra cuando esté lista (ver 'ready-to-show')
    webPreferences: {
      // Ruta al script de preload compilado por esbuild
      preload: join(__dirname, 'preload.cjs'),
      // Aislamiento de contexto: el renderer no tiene acceso a APIs de Node
      contextIsolation: true,
      // Node.js desactivado en el renderer (seguridad)
      nodeIntegration: false,
      // Sandbox desactivado solo porque el preload accede a ipcRenderer.
      // Si en el futuro el preload no necesita Node, activar sandbox: true.
      sandbox: false,
    },
  });

  // En desarrollo: cargar el servidor de Vite y abrir DevTools
  if (isDev && waitingForDevServer) {
    mainWindow.loadURL(waitingPageUrl());
    pollDevServer();
  } else if (isDev) {
    mainWindow.loadURL(DEV_URL);
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  } else {
    // En producción: build estático de SvelteKit servido por el protocolo app://
    // (ver app-protocol.ts — loadFile() deja la ventana en blanco).
    mainWindow.loadURL(uiUrl('/'));
  }

  // Mostrar la ventana cuando el contenido esté listo.
  // El fallback garantiza que la ventana aparezca aunque ready-to-show
  // no se dispare (ej. fallo de GPU cache con múltiples instancias).
  let shown = false;
  const showOnce = () => {
    if (!shown) { shown = true; mainWindow?.show(); }
  };
  mainWindow.once('ready-to-show', showOnce);
  setTimeout(showOnce, 4000);

  // Abrir los links externos en el browser del sistema, no en Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  // En desarrollo con el build estático, el título avisa de qué build se ve.
  if (windowTitle !== 'MIDOO Books') {
    mainWindow.on('page-title-updated', e => e.preventDefault());
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  console.log(`[Main] Ventana creada (${isDev ? 'desarrollo' : app.isPackaged ? 'producción' : 'build estático'})`);
}

// ─── Ciclo de vida de la aplicación ─────────────────────────────────────────

app.whenReady().then(async () => {
  console.log(`[Main] MIDOO Books v${app.getVersion()} iniciando...`);
  console.log(`[Main] Electron ${process.versions.electron}, Node.js ${process.versions.node}`);

  // 1. Inicializar la BD antes de cualquier otra cosa. Si no abre, se ofrece
  //    recuperarla; la app nunca arranca sin BD («modo degradado»).
  if (!(await openDatabaseOrRecover())) {
    app.exit(1);
    return;
  }
  // Avisar a la UI si una escritura en disco falla (y cuando se recupera).
  onSaveStatus(status => {
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send('db:saveStatus', status);
  });

  // 2. Registrar todos los handlers IPC
  registerAllHandlers();

  // 3. Protocolo local para servir imágenes del libro (PARTE 8)
  registerMidooMediaProtocol();

  // 4. Desarrollo sin Vite: build estático si existe; si no, página de espera.
  if (isDev && !(await devServerReachable())) {
    const built = staticBuildDate();
    if (built) {
      forceBuildUi();
      isDev = false;
      windowTitle = `MIDOO Books — build del ${formatBuildDate(built)}`;
      console.warn(`[Main] Vite no responde en ${DEV_URL}: cargo el build estático del ${formatBuildDate(built)}.`);
      console.warn('[Main] Los cambios del código no se verán hasta `npm run build` (o usa `npm run dev`).');
    } else {
      waitingForDevServer = true;
      console.warn(`[Main] Vite no responde en ${DEV_URL} y no hay build estático: esperando a \`npm run dev:web\`.`);
    }
  }

  // 5. Protocolo app:// para servir la UI desde el build estático
  if (!isDev) {
    registerAppProtocol();
  }

  // 6. Crear la ventana principal
  createWindow();

  // macOS: re-crear ventana al hacer clic en el ícono del dock
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Cerrar la app cuando todas las ventanas están cerradas (excepto en macOS)
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// Guardar la BD antes de cerrar. Si no se puede escribir, se pregunta antes de
// salir para no perder cambios en silencio.
let quitConfirmed = false;
app.on('before-quit', (event) => {
  if (quitConfirmed) return;
  if (closeDatabase()) return;
  event.preventDefault();
  const choice = dialog.showMessageBoxSync({
    type: 'error',
    title: 'MIDOO Books',
    message: 'No se pudieron guardar los últimos cambios en disco.',
    detail: `Comprueba que hay espacio libre y que la carpeta de datos no es de solo lectura:\n${userDataDir()}`,
    buttons: ['Reintentar', 'Salir sin guardar'],
    defaultId: 0,
    cancelId: 0,
  });
  if (choice === 1) quitConfirmed = true;
  app.quit();
});

// ─── Apertura de la BD con recuperación ─────────────────────────────────────

/**
 * Abre la BD. Si falla, explica el problema y ofrece las salidas posibles:
 * restaurar la copia válida más reciente (BD dañada), abrir la carpeta de datos
 * o salir. Devuelve true si la BD quedó abierta.
 */
async function openDatabaseOrRecover(): Promise<boolean> {
  for (;;) {
    try {
      await openDatabase();
      return true;
    } catch (err) {
      console.error('[Main] Error al abrir la base de datos:', err);
      const e = err instanceof DatabaseOpenError
        ? err
        : new DatabaseOpenError('io', 'No se pudo abrir la base de datos.', String(err));

      const canRestore = e.kind === 'corrupt';
      const canRetry = e.kind === 'io';
      const buttons = [
        ...(canRestore ? ['Restaurar la copia más reciente'] : []),
        ...(canRetry ? ['Reintentar'] : []),
        'Abrir carpeta de datos',
        'Salir',
      ];
      const extra = e.kind === 'migration'
        ? 'Hay una copia de seguridad previa en la carpeta «backups». Envía este mensaje al soporte.'
        : e.kind === 'newer-schema'
          ? 'Actualiza MIDOO Books a la última versión para abrir tus libros.'
          : e.kind === 'corrupt'
            ? 'El archivo dañado se conservará con otro nombre por si hace falta analizarlo.'
            : '';
      const choice = dialog.showMessageBoxSync({
        type: 'error',
        title: 'MIDOO Books',
        message: e.message,
        detail: [extra, e.detail ? `Detalle: ${e.detail}` : '', `Archivo: ${databaseFilePath()}`]
          .filter(Boolean).join('\n\n'),
        buttons,
        defaultId: 0,
        cancelId: buttons.length - 1,
      });
      const label = buttons[choice];
      if (label === 'Salir') return false;
      if (label === 'Abrir carpeta de datos') {
        await shell.openPath(userDataDir());
        continue;
      }
      if (label === 'Restaurar la copia más reciente') {
        const used = await replaceDamagedDatabaseWithLatestBackup();
        if (!used) {
          dialog.showMessageBoxSync({
            type: 'warning',
            title: 'MIDOO Books',
            message: 'No hay ninguna copia de seguridad válida.',
            detail: `Puedes buscar una copia en ${userDataDir()} o contactar con soporte.`,
            buttons: ['Aceptar'],
          });
          continue;
        }
        try {
          await openDatabase();
          const media = recoverMissingMediaAfterRecovery();
          dialog.showMessageBoxSync({
            type: 'info',
            title: 'MIDOO Books',
            message: 'Se restauró la copia de seguridad.',
            detail: `Copia usada: ${used}.${media ? ` Se recuperaron ${media} imágenes de la papelera.` : ''}\n\nSi no es la que esperabas, elige otra en Biblioteca → «Copias de seguridad».`,
            buttons: ['Continuar'],
          });
          return true;
        } catch (err2) {
          console.error('[Main] La copia restaurada tampoco abre:', err2);
          continue;
        }
      }
      // Reintentar: vuelve al bucle.
    }
  }
}
