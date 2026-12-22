function darkenHex(hex: string, factor = 0.78): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return '#163b2d';
  const r = Math.max(0, Math.round(parseInt(clean.slice(0, 2), 16) * factor));
  const g = Math.max(0, Math.round(parseInt(clean.slice(2, 4), 16) * factor));
  const b = Math.max(0, Math.round(parseInt(clean.slice(4, 6), 16) * factor));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function applyBrandTheme(primaryHex?: string | null): void {
  const primary = primaryHex && /^#[0-9A-Fa-f]{6}$/.test(primaryHex) ? primaryHex : '#1E4D3B';
  const hover = darkenHex(primary);
  document.documentElement.style.setProperty('--color-brand-primary', primary);
  document.documentElement.style.setProperty('--color-brand-primary-hover', hover);
}
