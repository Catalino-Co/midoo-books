/**
 * soft-hyphen-cleanup.ts — quita del DOM los guiones blandos que no partieron línea.
 *
 * El motor inserta guiones blandos (U+00AD) en todas las sílabas para que el navegador
 * pueda partir palabras igual en todos los sistemas (hyphenation.ts). Chromium los
 * escribe en la capa de texto del PDF aunque no se vean: la búsqueda y el copiar/pegar
 * del PDF devuelven «fun­ción» en vez de «función».
 *
 * Antes de imprimir, en /export-render, se recorren los textos ya maquetados y se
 * conservan solo los guiones blandos que caen al final de un renglón (los que se ven
 * como «-», con ancho). El resto se borra.
 *
 * No cambia la maqueta: el corte de líneas del navegador es voraz (elige el último
 * corte que cabe), así que quitar oportunidades de corte que no se usaron no mueve
 * ninguna línea. Los anchos tampoco cambian: un guion blando no usado mide 0.
 */

import { SOFT_HYPHEN } from './hyphenation';

/** Devuelve cuántos guiones blandos se quitaron. */
export function stripUnusedSoftHyphens(root: ParentNode): number {
  const walker = document.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT, {
    acceptNode: n => ((n as Text).data.includes(SOFT_HYPHEN) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
  });
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n as Text);

  const range = document.createRange();
  let removed = 0;
  // Dos fases: primero se mide todo (lectura) y después se escribe. Escribir un texto
  // invalida la maqueta; si se intercalan lecturas, el navegador recalcula el
  // documento entero en cada nodo.
  const writes: [Text, string][] = [];
  for (const node of nodes) {
    const data = node.data;
    // Guiones blandos que se conservan en este nodo.
    const keep = new Set<number>();
    // Por palabra: solo una palabra partida entre dos renglones puede tener un guion
    // blando en uso. Así se mide una vez por palabra y no una vez por sílaba.
    const wordRe = /[^\s]*\u00AD[^\s]*/gu;
    for (let m = wordRe.exec(data); m; m = wordRe.exec(data)) {
      const start = m.index;
      const end = start + m[0].length;
      range.setStart(node, start);
      range.setEnd(node, end);
      const tops = new Set(Array.from(range.getClientRects()).map(r => Math.round(r.top)));
      if (tops.size <= 1) continue; // palabra entera en un renglón: ningún guion en uso
      for (let i = data.indexOf(SOFT_HYPHEN, start); i !== -1 && i < end; i = data.indexOf(SOFT_HYPHEN, i + 1)) {
        if (i === 0 || i === data.length - 1) { keep.add(i); continue; }
        // El guion blando que partió la palabra se dibuja como «-»: tiene ancho. Los
        // demás miden 0. (No sirve comparar la altura de los caracteres vecinos: el
        // rectángulo del carácter justo después de un corte con guion a veces se
        // informa en el renglón anterior.)
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        const rects = range.getClientRects();
        if (rects.length === 0 || Array.from(rects).some(r => r.width > 0.5)) keep.add(i);
      }
    }
    let out = '';
    for (let i = 0; i < data.length; i++) {
      const ch = data[i]!;
      if (ch === SOFT_HYPHEN && !keep.has(i)) { removed++; continue; }
      out += ch;
    }
    if (out !== data) writes.push([node, out]);
  }
  range.detach();
  for (const [node, out] of writes) node.data = out;
  return removed;
}
