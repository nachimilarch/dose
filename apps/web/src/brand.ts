export type Brand = { name: string; tagline: string | null; primaryColor: string; accentColor: string; logoUrl: string | null };

export const DEFAULT_BRAND: Brand = { name: 'DOSE', tagline: null, primaryColor: '#5B52A3', accentColor: '#E81858', logoUrl: null };

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function darken(hex: string, keep: number) {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.round(v * keep).toString(16).padStart(2, '0'));
  return `#${c.join('')}`;
}

/** Applies a company's colours as CSS variables, picking readable text colours automatically. */
export function applyBrand(b: Pick<Brand, 'primaryColor' | 'accentColor'>) {
  const root = document.documentElement.style;
  const valid = (c: string, fallback: string) => (/^#[0-9a-fA-F]{6}$/.test(c) ? c : fallback);
  const primary = valid(b.primaryColor, DEFAULT_BRAND.primaryColor);
  const accent = valid(b.accentColor, DEFAULT_BRAND.accentColor);
  root.setProperty('--brand', primary);
  root.setProperty('--night', primary.toLowerCase() === DEFAULT_BRAND.primaryColor.toLowerCase() ? '#16123F' : darken(primary, 0.3));
  root.setProperty('--brand-ink', luminance(primary) > 0.45 ? '#161A22' : '#FFFFFF');
  root.setProperty('--accent', accent);
  root.setProperty('--accent-ink', luminance(accent) > 0.45 ? '#161A22' : '#FFFFFF');
}
