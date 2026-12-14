import type { Unit } from '../src/data/masters.js';

// The typed test bills of the agent eval (D24), all invented: one shop's customers and items, and notes as an owner
// would type or say them in English, Hindi and Telugu, with the draft each one should become. Add a bill when a real
// one is read wrongly; never change an expected answer to fit what the agents gave.

export const CUSTOMERS = {
  ravi: 'Ravi Kumar',
  lakshmi: 'Lakshmi Devi',
  ramesh: 'Ramesh',
  sita: 'Sita Reddy',
  irfan: 'Mohammed Irfan',
  anjali: 'Anjali Sharma',
  venkatesh: 'Venkatesh Rao',
  priya: 'Priya Textiles',
  sureshBabu: 'Suresh Babu',
  sureshNaidu: 'Suresh Naidu',
  srinivas: 'Srinivas',
} as const;
export type CustomerKey = keyof typeof CUSTOMERS;

type ShopItem = { name: string; aliases: string[]; unit: Unit; rate: number };
const item = (name: string, unit: Unit, rate: number, ...aliases: string[]): ShopItem => ({ name, aliases, unit, rate });

/** Rates in rupees. As in a real shop, only some items have their other names saved. */
export const ITEMS = {
  rice: item('Sona Masoori Rice', 'KGS', 60.5, 'chawal', 'బియ్యం'),
  basmati: item('Basmati Rice', 'KGS', 140),
  toorDal: item('Toor Dal', 'KGS', 150, 'arhar dal', 'kandi pappu'),
  moongDal: item('Moong Dal', 'KGS', 130, 'pesara pappu'),
  sugar: item('Sugar', 'KGS', 45, 'cheeni', 'చక్కెర'),
  atta: item('Wheat Atta', 'KGS', 48, 'gehu ka atta'),
  oil: item('Sunflower Oil', 'LTR', 155, 'tel', 'nune'),
  ghee: item('Cow Ghee', 'KGS', 620, 'neyyi'),
  milk: item('Milk', 'LTR', 56, 'doodh', 'paalu'),
  curd: item('Curd Packet', 'PAC', 30, 'dahi', 'perugu'),
  soap: item('Lux Soap', 'PCS', 35, 'sabun'),
  surf: item('Surf Excel 1kg', 'PAC', 140),
  biscuit: item('Parle-G Biscuit', 'PAC', 10),
  tea: item('Tata Tea Gold 250g', 'PAC', 165, 'chai patti'),
  eggs: item('Eggs', 'PCS', 7, 'anda', 'guddu'),
  onion: item('Onion', 'KGS', 35, 'pyaz', 'ullipaya'),
  potato: item('Potato', 'KGS', 30, 'aloo'),
  salt: item('Tata Salt', 'PAC', 28, 'namak', 'uppu'),
  water: item('Bisleri Water 1L', 'BTL', 20, 'water bottle'),
  notebook: item('Notebook 200 pages', 'PCS', 60),
  cement: item('ACC Cement', 'BAG', 420),
  saree: item('Cotton Saree', 'PCS', 850),
  stitching: item('Blouse Stitching', 'PCS', 250),
} as const;
export type ItemKey = keyof typeof ITEMS;

/**
 * What one line of the draft should be. item null: not in the shop's list. unit null: any. rate in rupees for one
 * `unit`; left out when no price was said, so the draft takes the list's price.
 */
export type ExpectedLine = { item: ItemKey | null; qty: number; unit: Unit | null; rate?: number; discount?: number };

export type Bill = {
  id: string;
  language: 'en' | 'hi' | 'te';
  text: string;
  customer: CustomerKey | null;
  lines: ExpectedLine[];
  /** The total said, in rupees. */
  total?: number;
};

const line = (itemKey: ItemKey | null, qty: number, unit: Unit | null, rate?: number, discount?: number): ExpectedLine => ({
  item: itemKey,
  qty,
  unit,
  ...(rate === undefined ? {} : { rate }),
  ...(discount === undefined ? {} : { discount }),
});

const inLanguage =
  (language: Bill['language']) =>
  ([text, customer, lines, total]: [string, CustomerKey | null, ExpectedLine[], number?], index: number): Bill => ({
    id: `${language}-${String(index + 1).padStart(2, '0')}`,
    language,
    text,
    customer,
    lines,
    ...(total === undefined ? {} : { total }),
  });

const english: Parameters<ReturnType<typeof inLanguage>>[0][] = [
  ['Ravi Kumar 2 kg sona masoori rice 60, 1 litre sunflower oil 155', 'ravi', [line('rice', 2, 'KGS', 60), line('oil', 1, 'LTR', 155)]],
  ['5 kg sugar at 44 and 2 packets of Parle-G biscuit for Lakshmi Devi', 'lakshmi', [line('sugar', 5, 'KGS', 44), line('biscuit', 2, 'PAC')]],
  ['Bill for Ramesh: 10 eggs, 2 Lux soap 70, total 140', 'ramesh', [line('eggs', 10, 'PCS'), line('soap', 2, 'PCS', 35)], 140],
  ['Sita Reddy took half kg toor dal and 250 grams cow ghee', 'sita', [line('toorDal', 0.5, 'KGS'), line('ghee', 0.25, 'KGS')]],
  ['2 bags ACC cement 420 each, loading charges 100, Venkatesh Rao', 'venkatesh', [line('cement', 2, 'BAG', 420), line(null, 1, null, 100)]],
  ['3 cotton sarees at 800 each less 100 discount for Anjali Sharma', 'anjali', [line('saree', 3, 'PCS', 800, 100)]],
  ['1 dozen eggs 84 Irfan', 'irfan', [line('eggs', 12, 'PCS', 7)]],
  ['basmati rice 10kg 1400', null, [line('basmati', 10, 'KGS', 140)]],
  ['Priya Textiles - 50 notebooks @ 55', 'priya', [line('notebook', 50, 'PCS', 55)]],
  ['Suresh Babu 2 surf excel 280, 1 tata salt 28, total 308', 'sureshBabu', [line('surf', 2, 'PAC', 140), line('salt', 1, 'PAC', 28)], 308],
  ['6 water bottles 20 rupees each', null, [line('water', 6, 'BTL', 20)]],
  ['4 kg onion 30/kg, 3 kg potato 25/kg, Lakshmi', 'lakshmi', [line('onion', 4, 'KGS', 30), line('potato', 3, 'KGS', 25)]],
  ['one and a half kg sugar for Ramesh', 'ramesh', [line('sugar', 1.5, 'KGS')]],
  ['Ravi bought 500 ml oil for 80 rupees and 1 kg atta', 'ravi', [line('oil', 0.5, 'LTR', 160), line('atta', 1, 'KGS')]],
  ['blouse stitching 2 pieces 250 each, Anjali', 'anjali', [line('stitching', 2, 'PCS', 250)]],
  ['tea powder 1 packet 165, milk 2 litres 112 for Sita', 'sita', [line('tea', 1, 'PAC', 165), line('milk', 2, 'LTR', 56)]],
  ['2 kg tomatoes 40 per kg, 1 kg onion 35', null, [line(null, 2, 'KGS', 40), line('onion', 1, 'KGS', 35)]],
  ['Mohammed Irfan 25 kg sona masuri rice 1450', 'irfan', [line('rice', 25, 'KGS', 58)]],
  ['3 curd packets, 2 litre milk, 1 bread 45 for Venkatesh', 'venkatesh', [line('curd', 3, 'PAC'), line('milk', 2, 'LTR'), line(null, 1, null, 45)]],
  ['to Srinivas: moong dal 2kg 260, call 9876543210', 'srinivas', [line('moongDal', 2, 'KGS', 130)]],
  ['Anjali 2 cotton saree 1700', 'anjali', [line('saree', 2, 'PCS', 850)]],
  ['3 lux soap rs 35, 500 g ghee', null, [line('soap', 3, 'PCS', 35), line('ghee', 0.5, 'KGS')]],
  ['half dozen eggs for Irfan', 'irfan', [line('eggs', 6, 'PCS')]],
  ['Venkatesh Rao: 10 bags cement rate 415, 2 tata salt', 'venkatesh', [line('cement', 10, 'BAG', 415), line('salt', 2, 'PAC')]],
  ['Priya Textiles 3 blouse stitching 750', 'priya', [line('stitching', 3, 'PCS', 250)]],
  ['2.5 kg toor dal @ 148 Ramesh', 'ramesh', [line('toorDal', 2.5, 'KGS', 148)]],
  ['milk 1 litre, sugar 2 kg 90, eggs 6', null, [line('milk', 1, 'LTR'), line('sugar', 2, 'KGS', 45), line('eggs', 6, 'PCS')]],
  ['Lakshmi Devi will pay later: 1 kg basmati 140', 'lakshmi', [line('basmati', 1, 'KGS', 140)]],
];

const hindi: typeof english = [
  ['Ravi ko 2 kilo chawal 60 rupaye kilo aur 1 litre tel 155', 'ravi', [line('rice', 2, 'KGS', 60), line('oil', 1, 'LTR', 155)]],
  ['Lakshmi Devi ko paanch kilo cheeni 44 ke bhaav se', 'lakshmi', [line('sugar', 5, 'KGS', 44)]],
  ['Ramesh ke liye ek darjan anda 84 rupaye', 'ramesh', [line('eggs', 12, 'PCS', 7)]],
  ['aadha kilo arhar dal aur ek pav ghee Sita Reddy ko', 'sita', [line('toorDal', 0.5, 'KGS'), line('ghee', 0.25, 'KGS')]],
  ['do packet namak 28 wala, teen sabun 35 wala', null, [line('salt', 2, 'PAC', 28), line('soap', 3, 'PCS', 35)]],
  ['Anjali ji ka hisaab: 2 kilo pyaz 70, 3 kilo aloo 90', 'anjali', [line('onion', 2, 'KGS', 35), line('potato', 3, 'KGS', 30)]],
  ['Irfan bhai ko dhai kilo basmati chawal 350 rupaye mein', 'irfan', [line('basmati', 2.5, 'KGS', 140)]],
  ['1 kilo moong dal 130, 2 litre doodh 112, total 242', null, [line('moongDal', 1, 'KGS', 130), line('milk', 2, 'LTR', 56)], 242],
  ['Suresh Babu ko das bori cement 410 rupaye bori', 'sureshBabu', [line('cement', 10, 'BAG', 410)]],
  ['chai patti 2 packet, biscuit 5 packet 50 rupaye, kul 380', null, [line('tea', 2, 'PAC'), line('biscuit', 5, 'PAC', 10)], 380],
  ['रवि कुमार को 2 किलो चावल 121 रुपये', 'ravi', [line('rice', 2, 'KGS', 60.5)]],
  ['रमेश को पाँच किलो प्याज 35 रुपये किलो और दो किलो आलू 30 रुपये किलो', 'ramesh', [line('onion', 5, 'KGS', 35), line('potato', 2, 'KGS', 30)]],
  ['लक्ष्मी को आधा लीटर तेल और 1 पैकेट नमक', 'lakshmi', [line('oil', 0.5, 'LTR'), line('salt', 1, 'PAC')]],
  ['सीता रेड्डी के लिए 3 सूती साड़ी 850 रुपये वाली', 'sita', [line('saree', 3, 'PCS', 850)]],
  ['दस अंडे सत्तर रुपये', null, [line('eggs', 10, 'PCS', 7)]],
  ['अंजलि को २५० ग्राम घी १५५ रुपये', 'anjali', [line('ghee', 0.25, 'KGS', 620)]],
  ['1 किलो टमाटर 40, 1 किलो प्याज 35, इरफान', 'irfan', [line(null, 1, 'KGS', 40), line('onion', 1, 'KGS', 35)]],
  ['वेंकटेश राव को डेढ़ किलो चीनी और एक किलो मूंग दाल 130', 'venkatesh', [line('sugar', 1.5, 'KGS'), line('moongDal', 1, 'KGS', 130)]],
  ['श्रीनिवास को 4 कॉपी 240 रुपये, छूट 20 रुपये', 'srinivas', [line('notebook', 4, 'PCS', 60, 20)]],
  ['दूध 3 लीटर 56 रुपये लीटर, दही 2 पैकेट 60 रुपये, कुल 228', null, [line('milk', 3, 'LTR', 56), line('curd', 2, 'PAC', 30)], 228],
  ['Sita ko teen litre doodh 168 rupaye', 'sita', [line('milk', 3, 'LTR', 56)]],
  ['do sau gram ghee aur chaar anda', null, [line('ghee', 0.2, 'KGS'), line('eggs', 4, 'PCS')]],
  ['Ramesh ko sadhe teen kilo aloo 30 rupaye kilo', 'ramesh', [line('potato', 3.5, 'KGS', 30)]],
  ['ek kilo atta 48, paav kilo ghee', null, [line('atta', 1, 'KGS', 48), line('ghee', 0.25, 'KGS')]],
  ['अंजलि शर्मा को 2 साबुन 35 रुपये वाले, 1 किलो चीनी', 'anjali', [line('soap', 2, 'PCS', 35), line('sugar', 1, 'KGS')]],
  ['रवि को बारह अंडे और एक लीटर दूध 56 रुपये', 'ravi', [line('eggs', 12, 'PCS'), line('milk', 1, 'LTR', 56)]],
  ['इरफान को 5 किलो आटा 230 रुपये', 'irfan', [line('atta', 5, 'KGS', 46)]],
  ['cheeni 2 kilo, chawal 10 kilo 58 ke bhaav, Suresh Naidu', 'sureshNaidu', [line('sugar', 2, 'KGS'), line('rice', 10, 'KGS', 58)]],
];

const telugu: typeof english = [
  ['రవికి 2 కిలోల బియ్యం 60 రూపాయలు, ఒక లీటరు నూనె 155', 'ravi', [line('rice', 2, 'KGS', 60), line('oil', 1, 'LTR', 155)]],
  ['లక్ష్మికి ఐదు కిలోల చక్కెర కిలో 44 రూపాయలు', 'lakshmi', [line('sugar', 5, 'KGS', 44)]],
  ['రమేష్‌కు డజను గుడ్లు 84 రూపాయలు', 'ramesh', [line('eggs', 12, 'PCS', 7)]],
  ['సీతా రెడ్డికి అర కిలో కందిపప్పు, పావు కిలో నెయ్యి', 'sita', [line('toorDal', 0.5, 'KGS'), line('ghee', 0.25, 'KGS')]],
  ['రెండు ప్యాకెట్లు ఉప్పు 28, మూడు సబ్బులు 35', null, [line('salt', 2, 'PAC', 28), line('soap', 3, 'PCS', 35)]],
  ['అంజలికి 2 కిలోల ఉల్లిపాయలు 70, 3 కిలోల బంగాళాదుంపలు 90', 'anjali', [line('onion', 2, 'KGS', 35), line('potato', 3, 'KGS', 30)]],
  ['ఇర్ఫాన్‌కు రెండున్నర కిలోల బాస్మతి బియ్యం 350 రూపాయలు', 'irfan', [line('basmati', 2.5, 'KGS', 140)]],
  ['ఒక కిలో పెసరపప్పు 130, రెండు లీటర్ల పాలు 112, మొత్తం 242', null, [line('moongDal', 1, 'KGS', 130), line('milk', 2, 'LTR', 56)], 242],
  ['సురేష్ బాబుకు పది బస్తాల సిమెంట్ బస్తా 410 రూపాయలు', 'sureshBabu', [line('cement', 10, 'BAG', 410)]],
  ['శ్రీనివాస్‌కు 4 నోట్‌బుక్‌లు ఒక్కోటి 60 రూపాయలు', 'srinivas', [line('notebook', 4, 'PCS', 60)]],
  ['Ravi ki rendu kilola biyyam 121 rupayalu', 'ravi', [line('rice', 2, 'KGS', 60.5)]],
  ['Lakshmi ki iravai guddlu 140 rupayalu', 'lakshmi', [line('eggs', 20, 'PCS', 7)]],
  ['Ramesh ku ara litre nune, oka packet uppu', 'ramesh', [line('oil', 0.5, 'LTR'), line('salt', 1, 'PAC')]],
  ['Venkatesh ku 3 packet perugu 90, 2 litre paalu 112', 'venkatesh', [line('curd', 3, 'PAC', 30), line('milk', 2, 'LTR', 56)]],
  ['Sita ki kilo kandi pappu 150, kilo pesara pappu 130', 'sita', [line('toorDal', 1, 'KGS', 150), line('moongDal', 1, 'KGS', 130)]],
  ['10 kilola bellam kilo 60, Anjali ki', 'anjali', [line(null, 10, 'KGS', 60)]],
  ['Suresh Naidu ki moodu cheeralu okkoti 850', 'sureshNaidu', [line('saree', 3, 'PCS', 850)]],
  ['aidu kilola ullipaya kilo 35, rendu kilola chakkera kilo 45, mottam 265', null, [line('onion', 5, 'KGS', 35), line('sugar', 2, 'KGS', 45)], 265],
  ['Irfan ku 6 water bottle 120 rupayalu', 'irfan', [line('water', 6, 'BTL', 20)]],
  ['Srinivas ku okatinnara kilo neyyi 930 rupayalu', 'srinivas', [line('ghee', 1.5, 'KGS', 620)]],
  ['Ramesh garu ki 2 litre paalu 112 rupayalu', 'ramesh', [line('milk', 2, 'LTR', 56)]],
  ['Anjali ki mudu kilola bangaladumpa 90', 'anjali', [line('potato', 3, 'KGS', 30)]],
  ['kilo ullipaya 35, ara kilo chakkera, Venkatesh', 'venkatesh', [line('onion', 1, 'KGS', 35), line('sugar', 0.5, 'KGS')]],
  ['రమేష్‌కు పదిహేను గుడ్లు, రెండు సబ్బులు 70 రూపాయలు', 'ramesh', [line('eggs', 15, 'PCS'), line('soap', 2, 'PCS', 35)]],
  ['సీతకు 5 కిలోల బియ్యం కిలో 58 రూపాయలు', 'sita', [line('rice', 5, 'KGS', 58)]],
  ['లక్ష్మి గారికి ఒక లీటరు పాలు 56', 'lakshmi', [line('milk', 1, 'LTR', 56)]],
  ['Irfan ku 10 packet biscuit 100, 1 packet uppu 28', 'irfan', [line('biscuit', 10, 'PAC', 10), line('salt', 1, 'PAC', 28)]],
  ['Srinivas ki 2 basta cement 840', 'srinivas', [line('cement', 2, 'BAG', 420)]],
];

export const BILLS: Bill[] = [...english.map(inLanguage('en')), ...hindi.map(inLanguage('hi')), ...telugu.map(inLanguage('te'))];
