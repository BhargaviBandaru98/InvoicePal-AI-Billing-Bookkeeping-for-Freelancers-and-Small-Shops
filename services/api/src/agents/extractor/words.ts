import type { Unit } from '../../data/masters.js';

// Word lists for our own bill parser (D17): English, Hindi and Telugu, in their scripts and in Latin letters.
// First guesses, tuned by the Phase 3 eval; the Hindi and Telugu words need the native-speaker review.

const unitWords: Record<Unit, string[]> = {
  KGS: ['kg', 'kgs', 'kilo', 'kilos', 'kilogram', 'kilograms', 'किलो', 'किग्रा', 'కిలో', 'కిలోలు', 'కిలోల', 'కేజీ', 'కేజీల', 'kilolu', 'kilola'],
  GMS: ['g', 'gm', 'gms', 'gram', 'grams', 'gramme', 'ग्राम', 'గ్రాము', 'గ్రాములు', 'గ్రాముల', 'gramulu', 'gramula'],
  QTL: ['quintal', 'quintals', 'qtl', 'क्विंटल', 'క్వింటాల్'],
  LTR: ['l', 'ltr', 'ltrs', 'litre', 'litres', 'liter', 'liters', 'लीटर', 'లీటరు', 'లీటర్', 'లీటర్లు', 'లీటర్ల', 'litrelu', 'litrela', 'literlu', 'literla'],
  MLT: ['ml', 'mls', 'मिली', 'మిల్లీ'],
  MTR: ['mtr', 'mtrs', 'metre', 'metres', 'meter', 'meters', 'मीटर', 'మీటరు', 'మీటర్'],
  BOX: ['box', 'boxes', 'डिब्बा', 'डिब्बे', 'డబ్బా', 'డబ్బాలు'],
  PAC: ['pack', 'packs', 'packet', 'packets', 'pkt', 'pkts', 'paket', 'पैकेट', 'ప్యాకెట్', 'ప్యాకెట్లు', 'ప్యాకెట్ల', 'packetlu', 'packetla'],
  DOZ: ['dozen', 'dozens', 'doz', 'dz', 'darjan', 'dajan', 'दर्जन', 'డజను', 'డజన్', 'డజన్ల'],
  BAG: ['bag', 'bags', 'bori', 'बोरी', 'बोरे', 'బస్తా', 'బస్తాలు', 'బస్తాల', 'basta', 'bastalu', 'bastala'],
  BTL: ['bottle', 'bottles', 'btl', 'botal', 'बोतल', 'సీసా', 'సీసాలు', 'సీసాల', 'బాటిల్', 'బాటిళ్లు', 'బాటిళ్ల'],
  PCS: ['pc', 'pcs', 'piece', 'pieces', 'nos', 'nag', 'पीस', 'नग', 'ముక్క', 'ముక్కలు'],
  PRS: ['pair', 'pairs', 'jodi', 'जोड़ी', 'జత'],
  SET: ['set', 'sets', 'सेट', 'సెట్'],
  OTH: [],
};

/** Unit word → D12 unit code. */
export const UNIT_BY_WORD = new Map<string, Unit>(
  Object.entries(unitWords).flatMap(([unit, list]) => list.map((word) => [word, unit as Unit] as const)),
);

// English
const EN_NUMBERS: ReadonlyArray<readonly [string, number]> = [
      ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8],
      ['nine', 9], ['ten', 10], ['eleven', 11], ['twelve', 12], ['thirteen', 13], ['fourteen', 14],
      ['fifteen', 15], ['sixteen', 16], ['seventeen', 17], ['eighteen', 18], ['nineteen', 19], ['twenty', 20],
      ['thirty', 30], ['forty', 40], ['fifty', 50], ['sixty', 60], ['seventy', 70], ['eighty', 80], ['ninety', 90],
      ['half', 0.5],
];

// Hindi in Latin letters
const HI_LATIN_NUMBERS: ReadonlyArray<readonly [string, number]> = [
      ['ek', 1], ['do', 2], ['teen', 3], ['tin', 3], ['char', 4], ['chaar', 4], ['paanch', 5], ['panch', 5],
      ['chhe', 6], ['chhah', 6], ['che', 6], ['saat', 7], ['aath', 8], ['ath', 8], ['nau', 9], ['das', 10],
      ['gyarah', 11], ['barah', 12], ['baarah', 12], ['terah', 13], ['chaudah', 14], ['pandrah', 15],
      ['solah', 16], ['satrah', 17], ['atharah', 18], ['unnis', 19], ['bees', 20], ['tees', 30], ['chalis', 40],
      ['chaalis', 40], ['pachas', 50], ['pachaas', 50], ['saath', 60], ['sattar', 70], ['assi', 80],
      ['nabbe', 90], ['aadha', 0.5], ['adha', 0.5], ['dedh', 1.5], ['derh', 1.5], ['dhai', 2.5], ['dhaai', 2.5],
      // The prices between the tens that shops use most; "saadhe teen" is 3 and a half.
      ['pachees', 25], ['pachis', 25], ['paintees', 35], ['paintis', 35], ['paintalis', 45], ['paintaalis', 45],
      ['pachpan', 55], ['painsath', 65], ['pachhattar', 75], ['pachattar', 75], ['saadhe', 0.5], ['sadhe', 0.5],
];

// Hindi
const HI_NUMBERS: ReadonlyArray<readonly [string, number]> = [
      ['एक', 1], ['दो', 2], ['तीन', 3], ['चार', 4], ['पांच', 5], ['पाँच', 5], ['छह', 6], ['छः', 6], ['सात', 7],
      ['आठ', 8], ['नौ', 9], ['दस', 10], ['ग्यारह', 11], ['बारह', 12], ['तेरह', 13], ['चौदह', 14], ['पंद्रह', 15],
      ['सोलह', 16], ['सत्रह', 17], ['अठारह', 18], ['उन्नीस', 19], ['बीस', 20], ['तीस', 30], ['चालीस', 40],
      ['पचास', 50], ['साठ', 60], ['सत्तर', 70], ['अस्सी', 80], ['नब्बे', 90], ['आधा', 0.5], ['डेढ़', 1.5],
      ['ढाई', 2.5], ['पच्चीस', 25], ['पैंतीस', 35], ['पैंतालीस', 45], ['पचपन', 55], ['पैंसठ', 65], ['पचहत्तर', 75],
      ['साढ़े', 0.5],
];

// Telugu in Latin letters
const TE_LATIN_NUMBERS: ReadonlyArray<readonly [string, number]> = [
      ['okati', 1], ['oka', 1], ['rendu', 2], ['moodu', 3], ['mudu', 3], ['naalugu', 4], ['nalugu', 4],
      ['aidu', 5], ['aidhu', 5], ['aaru', 6], ['edu', 7], ['yedu', 7], ['enimidi', 8], ['tommidi', 9],
      ['padi', 10], ['iravai', 20], ['muppai', 30], ['nalabhai', 40], ['yabhai', 50], ['yaabhai', 50],
      ['aravai', 60], ['debbai', 70], ['enabhai', 80], ['tombhai', 90], ['ara', 0.5],
      ['padakondu', 11], ['pannendu', 12], ['padamoodu', 13], ['padnalugu', 14], ['padihenu', 15], ['padaharu', 16],
      ['padihedu', 17], ['paddenimidi', 18], ['pantommidi', 19], ['okatinnara', 1.5], ['rendunnara', 2.5],
      ['moodunnara', 3.5],
];

// Telugu
const TE_NUMBERS: ReadonlyArray<readonly [string, number]> = [
      ['ఒకటి', 1], ['ఒక', 1], ['రెండు', 2], ['మూడు', 3], ['నాలుగు', 4], ['ఐదు', 5], ['ఆరు', 6], ['ఏడు', 7],
      ['ఎనిమిది', 8], ['తొమ్మిది', 9], ['పది', 10], ['ఇరవై', 20], ['ముప్పై', 30], ['నలభై', 40], ['యాభై', 50],
      ['అరవై', 60], ['డెబ్భై', 70], ['ఎనభై', 80], ['తొంభై', 90], ['అర', 0.5], ['ఒకటిన్నర', 1.5],
      ['రెండున్నర', 2.5], ['మూడున్నర', 3.5], ['పదకొండు', 11], ['పన్నెండు', 12], ['పదమూడు', 13], ['పద్నాలుగు', 14],
      ['పదిహేను', 15], ['పదహారు', 16], ['పదిహేడు', 17], ['పద్దెనిమిది', 18], ['పంతొమ్మిది', 19],
];

/** Number words → value. Hundred and thousand multiply what came before them (MULTIPLIERS). */
export const NUMBER_WORDS = new Map<string, number>(
  [...EN_NUMBERS, ...HI_LATIN_NUMBERS, ...HI_NUMBERS, ...TE_LATIN_NUMBERS, ...TE_NUMBERS]
    // ढ़ can be typed as one letter or two; the parser reads NFC, so the words are kept in it too.
    .map(([word, value]) => [word.normalize('NFC'), value] as const),
);

/** A quarter, only when a unit follows ("pav kilo", "పావు కిలో"): on its own, pav is also bread. */
export const QUARTER_WORDS = new Set(['pav', 'paav', 'paavu', 'पाव', 'పావు']);

export const MULTIPLIERS = new Map<string, number>([
  ['hundred', 100], ['thousand', 1000],
  ['sau', 100], ['hazaar', 1000], ['hazar', 1000], ['सौ', 100], ['हज़ार', 1000], ['हजार', 1000],
  ['vanda', 100], ['vandala', 100], ['vandalu', 100], ['nooru', 100], ['veyyi', 1000], ['vela', 1000], ['velu', 1000],
  ['వంద', 100], ['వందల', 100], ['వందలు', 100], ['నూరు', 100], ['వెయ్యి', 1000], ['వేల', 1000], ['వేలు', 1000],
]);

/** Words that mark a number as money, and where that number is: after the word (₹ 60, for 60), before it (60 rupaye) or either. */
export const PRICE_WORDS = new Map<string, 'next' | 'previous' | 'either'>([
  ...['₹', '@', 'at', 'for'].map((word) => [word, 'next'] as const),
  ...['rs', 'rs.', 'inr', 'रु', 'रु.', 'రూ', 'రూ.'].map((word) => [word, 'either'] as const),
  ...['rupee', 'rupees', 'rupaye', 'rupay', 'rupaiya', 'rupaiye', 'रुपये', 'रुपए', 'रुपया', 'రూపాయలు', 'రూపాయి', 'rupayalu', 'rupayi'].map(
    (word) => [word, 'previous'] as const,
  ),
]);

/** Words that make the money a price for one unit: "60 per kg", "har kilo 60", "44 ke bhaav se". */
export const PER_WORDS = new Set(['per', '/', 'har', 'prati', 'हर', 'प्रति', 'bhaav', 'bhav', 'भाव']);

/** Words that make the money a price for one piece of the item's own unit: "1 dozen soap 34 each", "sabun 35 wala". */
export const EACH_WORDS = new Set([
  ...['each', 'apiece', 'ఒక్కోటి', 'okkoti', 'okkokati'],
  ...['wala', 'wali', 'wale', 'vala', 'वाला', 'वाली', 'वाले'],
  ...['rate', 'रेट', 'రేటు'], // "10 bags cement rate 415"
]);

/** Words that start the stated total: "total 180", "kul 180". */
export const TOTAL_WORDS = new Set(['total', 'kul', 'कुल', 'टोटल', 'మొత్తం', 'mottam', 'tootal']);

/** Words for a discount: the parser leaves such a bill to the AI (D17). */
export const DISCOUNT_WORDS = new Set(['discount', 'off', 'less', 'chhoot', 'chhut', 'छूट', 'తగ్గింపు', 'discount.']);

/** Words between items: "rice and dal", "chawal aur dal". */
export const AND_WORDS = new Set(['and', 'aur', 'or', 'और', 'మరియు', 'inka', 'ఇంకా', 'mariyu', '&', '+']);

/** Words that mark the customer: "for Ravi", "Ravi ko", "Ravi ke liye", "रवि को". */
export const FOR_BEFORE = new Set(['for', 'to', 'customer', 'customer:', 'name', 'name:', 'party', 'party:']);
export const FOR_AFTER = new Set(['ko', 'को', 'kelie', 'keliye', 'గారికి', 'gariki']);
export const FOR_AFTER_PAIRS = [['ke', 'liye'], ['ke', 'lie'], ['के', 'लिए'], ['के', 'लिये']] as const;
/** Telugu adds -ki / -ku to the name: రవికి, రాముకు. */
export const TELUGU_FOR_SUFFIXES = ['కి', 'కు'];
/** The same in Latin letters, as its own word: "Ravi ki". Hindi has another "ki", so only after a known customer. */
export const TELUGU_FOR_AFTER = new Set(['ki', 'ku']);
/** Respect words after a name: "Irfan bhai ko", "Anjali ji". */
export const HONORIFICS = new Set(['ji', 'bhai', 'bhaiya', 'garu', 'जी', 'भाई', 'గారు']);

/** Filler words that are not part of an item's name. */
export const FILLER_WORDS = new Set([
  ...['of', 'the', 'a', 'an', 'x', '×', '-', ':', 'ka', 'ki', 'ke', 'का', 'की', 'के'],
  ...['bill', 'took', 'bought', 'call', 'phone', 'hisaab', 'hisab', 'se', 'mein', 'से', 'में', 'हिसाब'],
]);

/** Words that are Hindi or Telugu in Latin letters, to tell the language of a Latin-only bill. */
export const HINDI_LATIN_HINTS = new Set([
  ...['aur', 'ko', 'rupaye', 'rupay', 'liye', 'kul', 'chawal', 'har', 'wala', 'sau'],
  ...HI_LATIN_NUMBERS.map(([word]) => word),
]);
export const TELUGU_LATIN_HINTS = new Set([
  ...['mariyu', 'inka', 'rupayalu', 'mottam', 'biyyam', 'okkoti', 'vanda'],
  ...TE_LATIN_NUMBERS.map(([word]) => word),
]);
