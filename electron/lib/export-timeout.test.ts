import { describe, expect, it } from 'vitest';
import { exportReadyTimeoutMs } from './export-timeout';

describe('exportReadyTimeoutMs', () => {
  it('mantiene 60 s para libros chicos', () => {
    expect(exportReadyTimeoutMs(0)).toBe(60_000);
    expect(exportReadyTimeoutMs(200)).toBe(65_000);
  });
  it('crece con el libro (6.000 bloques → 3 min)', () => {
    expect(exportReadyTimeoutMs(6_000)).toBe(210_000);
  });
  it('no pasa de 15 min', () => {
    expect(exportReadyTimeoutMs(1_000_000)).toBe(15 * 60_000);
  });
});
