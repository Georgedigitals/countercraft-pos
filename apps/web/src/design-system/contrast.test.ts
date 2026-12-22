import { describe, expect, it } from 'vitest';

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return [r, g, b];
}

function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * (r ?? 0) + 0.7152 * (g ?? 0) + 0.0722 * (b ?? 0);
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

describe('design system WCAG AA contrast (>= 4.5:1)', () => {
  const pairs: Array<{ name: string; fg: string; bg: string }> = [
    { name: 'ink on canvas', fg: '#1a1816', bg: '#faf7f2' },
    { name: 'muted ink on canvas', fg: '#59534b', bg: '#faf7f2' },
    { name: 'ink on surface', fg: '#1a1816', bg: '#ffffff' },
    { name: 'muted ink on surface', fg: '#59534b', bg: '#ffffff' },
    { name: 'ink on subtle surface', fg: '#1a1816', bg: '#f2ece2' },
    { name: 'brand primary ink on brand primary', fg: '#ffffff', bg: '#1e4d3b' },
    { name: 'brand primary ink on brand hover', fg: '#ffffff', bg: '#163b2d' },
    { name: 'accent ink on accent', fg: '#ffffff', bg: '#c23b17' },
    { name: 'accent ink on accent hover', fg: '#ffffff', bg: '#a43011' },
    { name: 'highlight ink on soft highlight', fg: '#1a1816', bg: '#f2e5cf' },
    { name: 'success status ink on bg', fg: '#165e39', bg: '#e6f5ec' },
    { name: 'warning status ink on bg', fg: '#854705', bg: '#fdf1dd' },
    { name: 'danger status ink on bg', fg: '#a6221c', bg: '#fceae8' },
    { name: 'neutral status ink on bg', fg: '#3d3833', bg: '#efece6' },
    { name: 'ink on category clay', fg: '#1a1816', bg: '#f6dfd4' },
    { name: 'ink on category sage', fg: '#1a1816', bg: '#dfece3' },
    { name: 'ink on category ochre', fg: '#1a1816', bg: '#f6e9c9' },
    { name: 'ink on category slate', fg: '#1a1816', bg: '#e1e7f0' },
    { name: 'ink on category plum', fg: '#1a1816', bg: '#efe0ea' },
    { name: 'ink on category stone', fg: '#1a1816', bg: '#eae4da' },
  ];

  for (const pair of pairs) {
    it(`meets >= 4.5:1 for ${pair.name}`, () => {
      const ratio = contrastRatio(pair.fg, pair.bg);
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    });
  }
});
