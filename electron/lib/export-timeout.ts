/**
 * electron/lib/export-timeout.ts
 */

/**
 * Tiempo máximo para que /export-render pagine, cargue fuentes e imágenes.
 * Crece con el libro: 60 s de base + 25 ms por bloque, hasta 15 min. Un libro de
 * ~6.000 bloques (600+ páginas) pagina en ~6 s en un equipo modesto, así que el
 * margen es amplio; el límite solo evita una ventana colgada para siempre.
 */
export function exportReadyTimeoutMs(blockCount: number): number {
  const base = 60_000;
  const perBlock = 25;
  const max = 15 * 60_000;
  return Math.min(max, base + Math.max(0, blockCount) * perBlock);
}
