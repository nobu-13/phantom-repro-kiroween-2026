// WCAG 2.x contrast of the opaque token pairs used for text. This checks the tokens, not every rendered pixel
// (gradients, glow and translucency still need the human visual review).
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(path.join(import.meta.dirname, '../../src/renderer/styles/tokens.css'), 'utf8');
const rootBlock = /:root \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`).exec(rootBlock);
  if (!m) throw new Error(`token ${name} missing`);
  return m[1]!;
};

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x! + 0.05) / (y! + 0.05);
}

describe('design tokens', () => {
  it('keep the baseline palette exactly', () => {
    expect(token('color-background').toLowerCase()).toBe('#160b26');
    expect(token('color-panel').toLowerCase()).toBe('#2b1744');
    expect(token('color-primary').toLowerCase()).toBe('#ff8a3d');
    expect(token('color-accent').toLowerCase()).toBe('#b58cff');
    expect(token('color-text').toLowerCase()).toBe('#fff4df');
    expect(token('color-positive').toLowerCase()).toBe('#8ce0b4');
    expect(token('color-negative').toLowerCase()).toBe('#ff708a');
  });
  it('reproduce the baseline contrast figures (≈14.71:1 text/panel, ≈8.07:1 dark text on primary)', () => {
    expect(contrast(token('color-text'), token('color-panel'))).toBeCloseTo(14.71, 1);
    expect(contrast(token('color-text-on-primary'), token('color-primary'))).toBeCloseTo(8.07, 1);
  });
  const surfaces = ['color-background', 'color-panel', 'color-panel-raised', 'color-panel-sunken', 'color-surface-code'];
  const texts = ['color-text', 'color-text-muted', 'color-accent', 'color-primary', 'color-positive', 'color-negative', 'color-caution', 'color-gold'];
  for (const s of surfaces)
    for (const t of texts)
      it(`${t} on ${s} ≥ 4.5:1`, () => {
        expect(contrast(token(t), token(s))).toBeGreaterThanOrEqual(4.5);
      });
  it('disabled text stays readable (≥ 4.5:1) on the disabled surface', () => {
    expect(contrast(token('color-disabled-text'), token('color-disabled-surface'))).toBeGreaterThanOrEqual(4.5);
  });
  it('the focus ring is visible against every surface (≥ 3:1)', () => {
    for (const s of surfaces) expect(contrast(token('color-focus'), token(s))).toBeGreaterThanOrEqual(3);
  });
});
