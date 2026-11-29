import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { applyPdfMetadata } from './pdf-metadata';

describe('applyPdfMetadata', () => {
  it('escribe título, autor, asunto e idioma sin perder páginas', async () => {
    const src = await PDFDocument.create();
    src.addPage([504, 720]);
    src.addPage([504, 720]);
    const out = await applyPdfMetadata(await src.save(), {
      title: 'PostgreSQL Functions — Guía Profesional', author: 'Junior C. Rodríguez V.', subject: 'Funciones', language: 'es',
    });
    const doc = await PDFDocument.load(out);
    expect(doc.getPageCount()).toBe(2);
    expect(doc.getTitle()).toBe('PostgreSQL Functions — Guía Profesional');
    expect(doc.getAuthor()).toBe('Junior C. Rodríguez V.');
    expect(doc.getSubject()).toBe('Funciones');
    expect(doc.getCreator()).toBe('MIDOO Books');
    expect(doc.catalog.toString()).toContain('/Lang (es)');
  });
});
