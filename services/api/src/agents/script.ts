// Small script tools for the parser and the name matcher (D17): digits in three scripts, a simple transliteration
// of Devanagari and Telugu to Latin letters, and a folded key that spells the same name the same way.

const DEVANAGARI_DIGIT = 0x0966;
const TELUGU_DIGIT = 0x0c66;

/** Devanagari and Telugu digits to 0-9; everything else unchanged. */
export function latinDigits(text: string): string {
  return text.replace(/[\u0966-\u096F\u0C66-\u0C6F]/g, (d) => {
    const code = d.charCodeAt(0);
    return String(code >= TELUGU_DIGIT ? code - TELUGU_DIGIT : code - DEVANAGARI_DIGIT);
  });
}

export type Script = 'latin' | 'devanagari' | 'telugu';

/** Which scripts the letters of a text are written in. */
export function scriptsOf(text: string): Set<Script> {
  const found = new Set<Script>();
  if (/[A-Za-z]/.test(text)) found.add('latin');
  if (/[\u0900-\u097F]/.test(text)) found.add('devanagari');
  if (/[\u0C00-\u0C7F]/.test(text)) found.add('telugu');
  return found;
}

type Table = {
  consonants: Record<string, string>;
  vowels: Record<string, string>;
  signs: Record<string, string>;
  virama: string;
  anusvara: string[];
  visarga: string;
  /** Hindi drops the silent "a" at the end of a word (चावल → chaaval); Telugu keeps it. */
  dropFinalA: boolean;
};

const DEVANAGARI: Table = {
  consonants: {
    क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n',
    ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n', त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n',
    प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v',
    श: 'sh', ष: 'sh', स: 's', ह: 'h', ळ: 'l',
    क़: 'k', ख़: 'kh', ग़: 'g', ज़: 'z', ड़: 'r', ढ़: 'rh', फ़: 'f', य़: 'y',
  },
  vowels: {
    अ: 'a', आ: 'aa', इ: 'i', ई: 'ii', उ: 'u', ऊ: 'uu', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o',
  },
  signs: { 'ा': 'aa', 'ि': 'i', 'ी': 'ii', 'ु': 'u', 'ू': 'uu', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॅ': 'e', 'ॉ': 'o' },
  virama: '्',
  anusvara: ['ं', 'ँ'],
  visarga: 'ः',
  dropFinalA: true,
};

const TELUGU: Table = {
  consonants: {
    క: 'k', ఖ: 'kh', గ: 'g', ఘ: 'gh', ఙ: 'n', చ: 'ch', ఛ: 'chh', జ: 'j', ఝ: 'jh', ఞ: 'n',
    ట: 't', ఠ: 'th', డ: 'd', ఢ: 'dh', ణ: 'n', త: 't', థ: 'th', ద: 'd', ధ: 'dh', న: 'n',
    ప: 'p', ఫ: 'ph', బ: 'b', భ: 'bh', మ: 'm', య: 'y', ర: 'r', ఱ: 'r', ల: 'l', ళ: 'l', వ: 'v',
    శ: 'sh', ష: 'sh', స: 's', హ: 'h',
  },
  vowels: {
    అ: 'a', ఆ: 'aa', ఇ: 'i', ఈ: 'ii', ఉ: 'u', ఊ: 'uu', ఋ: 'ri', ఎ: 'e', ఏ: 'e', ఐ: 'ai', ఒ: 'o', ఓ: 'o', ఔ: 'au',
  },
  // Long ē and ō are written e and o: in Latin spellings of Hindi, "ee" and "oo" mean ī and ū (foldKey).
  signs: { 'ా': 'aa', 'ి': 'i', 'ీ': 'ii', 'ు': 'u', 'ూ': 'uu', 'ృ': 'ri', 'ె': 'e', 'ే': 'e', 'ై': 'ai', 'ొ': 'o', 'ో': 'o', 'ౌ': 'au' },
  virama: '్',
  anusvara: ['ం', 'ఁ'],
  visarga: 'ః',
  dropFinalA: false,
};

const NUKTA = '़';

function tableFor(char: string): Table | null {
  const code = char.charCodeAt(0);
  if (code >= 0x0900 && code <= 0x097f) return DEVANAGARI;
  if (code >= 0x0c00 && code <= 0x0c7f) return TELUGU;
  return null;
}

/** One word of Devanagari or Telugu in plain Latin letters, e.g. "चावल" → "chaaval", "బియ్యం" → "biyyam". */
function transliterateWord(word: string, table: Table): string {
  // Precomposed nukta letters (क़ …) and the base + nukta pair spell the same.
  const chars = [...word.normalize('NFC')];
  let out = '';
  let pendingA = false; // a consonant written so far still carries its silent "a"
  for (let i = 0; i < chars.length; i++) {
    let ch = chars[i]!;
    if (chars[i + 1] === NUKTA) {
      ch += NUKTA;
      i++;
    }
    const consonant = table.consonants[ch];
    if (consonant !== undefined) {
      if (pendingA) out += 'a';
      out += consonant;
      pendingA = true;
      continue;
    }
    const sign = table.signs[ch];
    if (sign !== undefined) {
      out += sign;
      pendingA = false;
      continue;
    }
    if (ch === table.virama) {
      pendingA = false;
      continue;
    }
    if (pendingA) out += 'a';
    pendingA = false;
    if (table.anusvara.includes(ch)) {
      const next = chars[i + 1];
      const nextSound = next ? (table.consonants[next] ?? '') : '';
      // Before p, b, m (and at the end of a Telugu word) it sounds "m"; elsewhere "n".
      out += /^[pbm]/.test(nextSound) || (next === undefined && !table.dropFinalA) ? 'm' : 'n';
    } else if (ch === table.visarga) out += 'h';
    else out += table.vowels[ch] ?? (ch === NUKTA ? '' : ch);
  }
  if (pendingA && !table.dropFinalA) out += 'a';
  return out;
}

/** Devanagari and Telugu words in Latin letters; Latin text is kept. */
export function transliterate(text: string): string {
  return text.replace(/[\p{Script=Devanagari}\p{Script=Telugu}]+/gu, (word) => {
    const table = tableFor(word[0]!);
    return table ? transliterateWord(word, table) : word;
  });
}

/**
 * A spelling-tolerant key: the same name typed in any of the three scripts or spelled a little differently gives
 * the same key (चावल, chawal, chaawal → "caval"; బియ్యం, biyyam, biyam → "biyam").
 */
export function foldKey(text: string): string {
  return transliterate(latinDigits(text).toLowerCase())
    .normalize('NFKD')
    .replace(/\p{M}/gu, '') // accents left after NFKD (é → e)
    .replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f')
    .replace(/sh/g, 's')
    .replace(/chh?/g, 'c')
    .replace(/([kgjtdb])h/g, '$1')
    .replace(/w/g, 'v')
    .replace(/z/g, 'j')
    .replace(/q/g, 'k')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/(.)\1+/g, '$1');
}
