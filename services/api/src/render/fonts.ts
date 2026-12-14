import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { BillStyle } from '../data/accounts.js';

type BillFont = BillStyle['font'];

/**
 * The Noto fonts of the invoice (D14), from the @fontsource packages. Latin and Latin-extended (which has
 * the ₹ sign) for every bill, plus Devanagari and Telugu, each regular and bold, in the plain and the serif letters an owner can choose (D38). The unicode ranges are the
 * packages' own, so a browser fetches only the files a page needs.
 */
type FontFile = { file: string; pkg: string; style: BillFont; family: string; weight: 400 | 700; range: string };

const LATIN =
  'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD';
const LATIN_EXT =
  'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF';
const DEVANAGARI =
  'U+0900-097F,U+1CD0-1CF4,U+1CF7-1CF9,U+200C-200D,U+20A8,U+20B9,U+20F0,U+25CC,U+A830-A839,U+A8E0-A8FF,U+11B00-11B0A';
const TELUGU = 'U+0951-0952,U+0964-0965,U+0C00-0C7F,U+1CDA,U+1CF2,U+200C-200D,U+25CC';

const SCRIPTS = [
  { subset: 'latin', pkg: '', family: '', range: LATIN },
  { subset: 'latin-ext', pkg: '', family: '', range: LATIN_EXT },
  { subset: 'devanagari', pkg: '-devanagari', family: ' Devanagari', range: DEVANAGARI },
  { subset: 'telugu', pkg: '-telugu', family: ' Telugu', range: TELUGU },
];

export const FONT_FILES: FontFile[] = (
  [
    { style: 'sans', pkg: 'noto-sans', family: 'Noto Sans' },
    { style: 'serif', pkg: 'noto-serif', family: 'Noto Serif' },
  ] as const
).flatMap((font) =>
  ([400, 700] as const).flatMap((weight) =>
    SCRIPTS.map((script) => ({
      file: `${font.pkg}${script.pkg}-${script.subset}-${weight}-normal.woff2`,
      pkg: `@fontsource/${font.pkg}${script.pkg}`,
      style: font.style,
      family: `${font.family}${script.family}`,
      weight,
      range: script.range,
    })),
  ),
);

export const FONT_STACKS: Record<BillFont, string> = {
  sans: "'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Telugu', sans-serif",
  serif: "'Noto Serif', 'Noto Serif Devanagari', 'Noto Serif Telugu', serif",
};

const require = createRequire(import.meta.url);
const bytes = new Map<string, Buffer>();

/** The font file's bytes, read once. Undefined for a name that is not one of ours. */
export function fontBytes(file: string): Buffer | undefined {
  const font = FONT_FILES.find((f) => f.file === file);
  if (!font) return undefined;
  let data = bytes.get(file);
  if (!data) {
    data = readFileSync(join(dirname(require.resolve(`${font.pkg}/package.json`)), 'files', file));
    bytes.set(file, data);
  }
  return data;
}

/** @font-face rules: linked to /assets/ for the page, or embedded as data for the PDF (no network). */
export function fontFaces(mode: 'linked' | 'embedded', style: BillFont = 'sans'): string {
  return FONT_FILES.filter((f) => f.style === style).map((f) => {
    const src =
      mode === 'linked'
        ? `/assets/${f.file}`
        : `data:font/woff2;base64,${(fontBytes(f.file) ?? Buffer.alloc(0)).toString('base64')}`;
    return `@font-face{font-family:'${f.family}';font-style:normal;font-weight:${f.weight};font-display:swap;src:url(${src}) format('woff2');unicode-range:${f.range};}`;
  }).join('\n');
}
