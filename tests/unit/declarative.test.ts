import { describe, expect, it } from 'vitest';
import { parseDeclarativeOptions } from '../../src/declarative';

const from = (attrs: Record<string, string>) => (name: string) => attrs[name] ?? null;

describe('declarative options', () => {
  it('reads stretch, mode, numbers and lazy; ignores invalid values', () => {
    expect(
      parseDeclarativeOptions(from({ stretch: 'expansive', mode: 'single-dom', 'max-width': '1.5', lazy: '' }))
    ).toEqual({ stretchStyle: 'expansive', mode: 'single-dom', maxKashidaWidth: 1.5, lazy: true });
    expect(parseDeclarativeOptions(from({ stretch: 'wide', 'max-width': 'x' }))).toEqual({});
  });
});
