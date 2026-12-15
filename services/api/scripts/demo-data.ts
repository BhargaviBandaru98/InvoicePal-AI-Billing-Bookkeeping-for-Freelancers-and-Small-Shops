// Fills one demo shop with about a month of made-up sales, payments, udhaar and expenses, to show the app with. It uses
// the stores the app uses, so totals, stock, dues and bill numbers are worked out by the same code. Every record has its
// own key: running it again adds only what is new, such as today's bills. Customers get no phone number, so no
// reminder can reach a stranger. Shows the plan; writes only with --apply.
// Usage: npm run demo:data --workspace services/api -- <businessId> [--apply]
import { connectMongo, disconnectMongo } from '../src/data/mongo.js';
import { createMongoAccountStore } from '../src/data/accounts.js';
import { createMongoExpenseStore, type ExpenseFields } from '../src/data/expenses.js';
import { createMongoInvoiceStore } from '../src/data/invoices.js';
import { createMongoLedgerStore, type PaymentMode } from '../src/data/ledger.js';
import { createMongoMasterStore, type ItemRecord, type Unit } from '../src/data/masters.js';
import { loadEnv } from '../src/config/env.js';
import { buildDraft } from '../src/domain/draft.js';
import { addDays, DEFAULT_DUE_DAYS, financialYear, indiaDate } from '../src/domain/invoice.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('info', 'api');
const FIRST_DAY = '2026-11-15';

/** Name, other names it is asked for by, unit, price in rupees, stock on the shelf today, low-stock level, amounts sold. */
type Row = [name: string, aliases: string[], unit: Unit, rupees: number, stock: number, lowAt: number, sold: number[]];
const LOOSE = [0.25, 0.5, 1, 1, 2];
const SPICE = [0.05, 0.1, 0.1, 0.25];
const NUTS = [0.1, 0.1, 0.25, 0.5];
const ONE = [1, 1, 1, 2];
const ITEMS: Row[] = [
  // Dals and pulses
  ['Toor Dal', ['kandi pappu', 'arhar dal', 'కంది పప్పు', 'अरहर दाल'], 'KGS', 135, 42, 10, LOOSE],
  ['Moong Dal', ['pesara pappu', 'పెసర పప్పు', 'मूंग दाल'], 'KGS', 120, 28, 8, LOOSE],
  ['Chana Dal', ['senaga pappu', 'శనగ పప్పు', 'चना दाल'], 'KGS', 92, 31, 8, LOOSE],
  ['Urad Dal', ['minapa pappu', 'మినప పప్పు', 'उड़द दाल'], 'KGS', 130, 6.5, 8, LOOSE],
  ['Masoor Dal', ['erra pappu', 'ఎర్ర పప్పు', 'मसूर दाल'], 'KGS', 96, 18, 5, LOOSE],
  ['Kabuli Chana', ['chole', 'కాబూలీ శనగలు', 'काबुली चना'], 'KGS', 128, 16, 5, LOOSE],
  ['Rajma', ['రాజ్మా', 'राजमा'], 'KGS', 155, 12, 4, LOOSE],
  ['Green Gram', ['pesalu', 'పెసలు', 'साबुत मूंग'], 'KGS', 115, 15, 5, LOOSE],
  // Rice, flours and grains
  ['Sona Masoori Rice', ['biyyam', 'chawal', 'బియ్యం', 'चावल'], 'KGS', 62, 240, 50, [2, 5, 5, 10]],
  ['Basmati Rice', ['బాస్మతి బియ్యం', 'बासमती चावल'], 'KGS', 125, 46, 10, [1, 1, 2, 5]],
  ['Idli Rice', ['idli biyyam', 'ఇడ్లీ బియ్యం'], 'KGS', 46, 38, 10, [1, 2, 2]],
  ['Wheat Atta', ['godhuma pindi', 'గోధుమ పిండి', 'आटा'], 'KGS', 48, 64, 15, [1, 2, 5, 5]],
  ['Maida', ['మైదా', 'मैदा'], 'KGS', 44, 14, 5, [0.5, 1, 1]],
  ['Bombay Rava', ['sooji', 'ravva', 'రవ్వ', 'सूजी'], 'KGS', 50, 17, 5, [0.5, 1, 1]],
  ['Besan', ['senaga pindi', 'శనగ పిండి', 'बेसन'], 'KGS', 105, 4, 5, [0.25, 0.5, 1]],
  ['Poha', ['atukulu', 'అటుకులు', 'पोहा'], 'KGS', 64, 13, 4, [0.5, 1]],
  ['Ragi Flour', ['ragi pindi', 'రాగి పిండి', 'रागी आटा'], 'KGS', 62, 11, 4, [0.5, 1]],
  // Cooking oils and ghee
  ['Sunflower Oil', ['సన్‌ఫ్లవర్ నూనె', 'सूरजमुखी तेल'], 'LTR', 162, 52, 15, ONE],
  ['Groundnut Oil', ['palli nune', 'పల్లీ నూనె', 'मूंगफली तेल'], 'LTR', 195, 24, 8, ONE],
  ['Mustard Oil', ['avanune', 'ఆవ నూనె', 'सरसों तेल'], 'LTR', 188, 9, 4, [1]],
  ['Sesame Oil', ['nuvvula nune', 'నువ్వుల నూనె', 'तिल तेल'], 'LTR', 380, 7, 3, [0.5, 1]],
  ['Coconut Oil', ['kobbari nune', 'కొబ్బరి నూనె', 'नारियल तेल'], 'LTR', 340, 8, 3, [0.25, 0.5]],
  ['Cow Ghee', ['neyyi', 'నెయ్యి', 'घी'], 'KGS', 640, 5.5, 3, [0.25, 0.5, 0.5, 1]],
  // Nuts, seeds and dry fruits
  ['Cashew Nuts', ['kaju', 'jeedi pappu', 'జీడి పప్పు', 'काजू'], 'KGS', 960, 6, 2, NUTS],
  ['Almonds', ['badam', 'బాదం', 'बादाम'], 'KGS', 880, 1.4, 2, NUTS],
  ['Raisins', ['kishmish', 'ఎండు ద్రాక్ష', 'किशमिश'], 'KGS', 420, 4, 1, NUTS],
  ['Peanuts', ['palli', 'పల్లీలు', 'मूंगफली'], 'KGS', 145, 22, 6, [0.25, 0.5, 1]],
  ['Dates', ['kharjuram', 'ఖర్జూరం', 'खजूर'], 'KGS', 260, 7, 2, [0.25, 0.5]],
  ['Walnuts', ['akhrot', 'అక్రోట్', 'अखरोट'], 'KGS', 1250, 2.5, 1, [0.1, 0.25]],
  ['Sesame Seeds', ['nuvvulu', 'నువ్వులు', 'तिल'], 'KGS', 230, 5, 1, [0.1, 0.25]],
  // Spices and seasonings
  ['Turmeric Powder', ['pasupu', 'haldi', 'పసుపు', 'हल्दी'], 'KGS', 260, 6, 1, SPICE],
  ['Red Chilli Powder', ['karam', 'mirchi powder', 'కారం', 'लाल मिर्च'], 'KGS', 340, 7, 2, [0.1, 0.25, 0.5]],
  ['Coriander Powder', ['dhaniya', 'ధనియాల పొడి', 'धनिया पाउडर'], 'KGS', 240, 5, 1, SPICE],
  ['Cumin Seeds', ['jeera', 'jeelakarra', 'జీలకర్ర', 'जीरा'], 'KGS', 380, 0.7, 1, SPICE],
  ['Mustard Seeds', ['avalu', 'rai', 'ఆవాలు', 'राई'], 'KGS', 120, 4, 1, SPICE],
  ['Black Pepper', ['miriyalu', 'మిరియాలు', 'काली मिर्च'], 'KGS', 920, 1.8, 0.5, [0.05, 0.1]],
  ['Cardamom', ['elaichi', 'యాలకులు', 'इलायची'], 'KGS', 3200, 0.6, 0.2, [0.01, 0.02, 0.05]],
  ['Cloves', ['lavangalu', 'లవంగాలు', 'लौंग'], 'KGS', 1100, 0.8, 0.2, [0.02, 0.05]],
  ['Tamarind', ['chintapandu', 'చింతపండు', 'इमली'], 'KGS', 190, 9, 2, [0.25, 0.5]],
  ['Garam Masala 100 g', ['గరం మసాలా', 'गरम मसाला'], 'PAC', 78, 22, 5, [1]],
  // Daily essentials and packaged basics
  ['Salt 1 kg', ['uppu', 'namak', 'ఉప్పు', 'नमक'], 'PAC', 25, 48, 12, ONE],
  ['Sugar', ['panchadara', 'cheeni', 'పంచదార', 'चीनी'], 'KGS', 46, 72, 20, [1, 1, 2]],
  ['Jaggery', ['bellam', 'gud', 'బెల్లం', 'गुड़'], 'KGS', 70, 16, 5, [0.5, 1]],
  ['Tea Powder 250 g', ['chai patti', 'టీ పొడి', 'चाय पत्ती'], 'PAC', 140, 26, 8, [1]],
  ['Instant Coffee 50 g', ['కాఫీ పొడి', 'कॉफी'], 'PAC', 165, 11, 4, [1]],
  ['Milk 500 ml', ['paalu', 'doodh', 'పాలు', 'दूध'], 'PAC', 30, 36, 12, [1, 2, 2, 4]],
  ['Eggs', ['guddu', 'anda', 'గుడ్లు', 'अंडे'], 'DOZ', 84, 18, 5, [0.5, 1, 1, 2]],
  ['Bread', ['బ్రెడ్', 'ब्रेड'], 'PAC', 45, 9, 4, [1]],
  ['Noodles 70 g', ['నూడుల్స్', 'नूडल्स'], 'PAC', 15, 60, 20, [2, 4]],
  ['Glucose Biscuits', ['బిస్కెట్లు', 'बिस्कुट'], 'PAC', 10, 85, 24, [2, 5]],
  ['Papad 200 g', ['appadalu', 'అప్పడాలు', 'पापड़'], 'PAC', 68, 14, 5, [1]],
  ['Mango Pickle 300 g', ['avakaya', 'ఆవకాయ', 'आम का अचार'], 'BTL', 98, 12, 4, [1]],
  // Household and personal basics
  ['Bath Soap 100 g', ['sabbu', 'సబ్బు', 'साबुन'], 'PCS', 42, 54, 15, [1, 2, 4]],
  ['Detergent Powder 1 kg', ['surf', 'డిటర్జెంట్ పొడి', 'डिटर्जेंट'], 'PAC', 118, 19, 6, [1]],
  ['Dishwash Bar', ['గిన్నెల సబ్బు', 'बर्तन साबुन'], 'PCS', 20, 5, 10, ONE],
  ['Toothpaste 100 g', ['టూత్‌పేస్ట్', 'टूथपेस्ट'], 'PCS', 68, 23, 6, [1]],
  ['Shampoo Sachet', ['షాంపూ', 'शैम्पू'], 'PCS', 2, 140, 40, [5, 10]],
  ['Agarbatti', ['అగరబత్తి', 'अगरबत्ती'], 'PAC', 25, 33, 10, ONE],
  ['Matchbox', ['aggipetti', 'అగ్గిపెట్టె', 'माचिस'], 'PCS', 2, 90, 30, [2, 5]],
  ['Floor Cleaner 500 ml', ['ఫ్లోర్ క్లీనర్', 'फ्लोर क्लीनर'], 'BTL', 112, 10, 4, [1]],
];

/** late: buys on udhaar and has not paid for long, for the dues and reminders screens. */
const CUSTOMERS: [name: string, language: 'en' | 'hi' | 'te', late?: true][] = [
  ['Lakshmi Devi', 'te'],
  ['Ravi Kumar', 'te'],
  ['Srinivas Reddy', 'te', true],
  ['Anjali Sharma', 'hi'],
  ['Mohammed Irfan', 'hi'],
  ['Padma Rao', 'te'],
  ['Suresh Babu', 'te', true],
  ['Kavitha Naidu', 'te'],
  ['Rajesh Gupta', 'hi'],
  ['Fatima Begum', 'hi'],
  ['Venkatesh Goud', 'te'],
  ['Sunita Agarwal', 'hi'],
  ['Praveen Chary', 'en'],
  ['Swathi Mudiraj', 'te', true],
  ['John Prakash', 'en'],
  ['Ramesh Yadav', 'hi'],
  ['Meena Kumari', 'en'],
  ['Sai Teja Tiffins', 'te'],
];

type Expense = [day: string, vendor: string, rupees: number, category: ExpenseFields['category'], mode: PaymentMode, note: string | null];
const EXPENSES: Expense[] = [
  ['2026-11-15', 'Sri Balaji Wholesale Traders', 14800, 'stock_purchase', 'bank', 'Rice and dals'],
  ['2026-11-17', 'Osmangunj Oil Depot', 9650, 'stock_purchase', 'upi', 'Oil and ghee'],
  ['2026-11-18', 'Auto charges', 450, 'transport', 'cash', 'Goods from the wholesale market'],
  ['2026-11-20', 'TGSPDCL', 1940, 'utilities', 'upi', 'Electricity bill'],
  ['2026-11-21', 'Begum Bazar Dry Fruits', 7200, 'stock_purchase', 'upi', 'Cashew, badam, raisins'],
  ['2026-11-23', 'Carry bags and tape', 620, 'supplies', 'cash', null],
  ['2026-11-25', 'Sri Balaji Wholesale Traders', 11300, 'stock_purchase', 'bank', 'Atta, sugar, rice'],
  ['2026-11-27', 'Weighing scale repair', 750, 'repairs', 'cash', null],
  ['2026-11-30', 'Internet and phone', 599, 'utilities', 'upi', null],
  ['2026-12-01', 'Shop rent', 8500, 'rent', 'bank', 'December'],
  ['2026-12-01', 'Helper salary', 9000, 'salaries', 'cash', 'November'],
  ['2026-12-03', 'Sri Balaji Wholesale Traders', 13900, 'stock_purchase', 'bank', 'Rice and dals'],
  ['2026-12-05', 'Osmangunj Oil Depot', 8700, 'stock_purchase', 'upi', 'Oil'],
  ['2026-12-06', 'Auto charges', 480, 'transport', 'cash', 'Goods from the wholesale market'],
  ['2026-12-09', 'Daily Needs Distributors', 6400, 'stock_purchase', 'upi', 'Soap, biscuits, noodles'],
  ['2026-12-11', 'Bill rolls and bags', 540, 'supplies', 'cash', null],
  ['2026-12-14', 'Begum Bazar Spices', 4100, 'stock_purchase', 'cash', 'Chilli, jeera, turmeric'],
];

/** The same numbers for the same seed, so a second run plans the same bills (mulberry32). */
function randomOf(seed: string): () => number {
  let a = [...seed].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type PlannedBill = {
  key: string;
  at: Date;
  date: string;
  customer: string | null;
  lines: { item: Row; qty: number }[];
  /** Null: not paid by today. */
  payment: { date: string; mode: PaymentMode; part: number } | null;
};

function planBills(today: string, now: Date): PlannedBill[] {
  const bills: PlannedBill[] = [];
  for (let date = FIRST_DAY; date <= today; date = addDays(date, 1)) {
    const random = randomOf(date);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
    const weekend = [0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());
    const count = 6 + Math.floor(random() * 3) + (weekend ? 3 : 0);
    for (let n = 0; n < count; n++) {
      // From 8 in the morning to 9 at night, India time.
      const at = new Date(`${date}T08:00:00+05:30`);
      at.setUTCMinutes(Math.floor(((n + random()) * 780) / count));
      const [customer, , late] = random() < 0.45 ? pick(CUSTOMERS) : [null, 'en', undefined];
      const lines = new Map<Row, number>();
      const size = customer ? 4 + Math.floor(random() * 5) : 2 + Math.floor(random() * 4);
      while (lines.size < size) {
        const item = pick(ITEMS);
        lines.set(item, pick(item[6]));
      }
      const credit = customer !== null && random() < 0.6;
      const paidOn = credit ? addDays(date, late ? 25 : 3 + Math.floor(random() * 9)) : date;
      const payment = { date: paidOn, mode: pick(['cash', 'cash', 'upi', 'upi', 'upi', 'bank'] as const), part: credit && random() < 0.25 ? 0.5 : 1 };
      if (at > now) continue;
      bills.push({
        key: `demo-bill-${date}-${String(n).padStart(2, '0')}`,
        at,
        date,
        customer,
        lines: [...lines].map(([item, qty]) => ({ item, qty })),
        payment: paidOn <= today ? payment : null,
      });
    }
  }
  return bills;
}

const thousandths = (qty: number) => Math.round(qty * 1000);

async function main(businessId: string, apply: boolean): Promise<void> {
  const env = loadEnv();
  const now = new Date();
  const today = indiaDate(now);
  await connectMongo(env.MONGODB_URI);
  const business = await createMongoAccountStore().getBusiness(businessId);
  if (!business) throw new Error('No such business');

  const bills = planBills(today, now);
  const expenses = EXPENSES.filter(([day]) => day <= today);
  for (const month of new Set(bills.map((b) => b.date.slice(0, 7)))) {
    const rows = bills.filter((b) => b.date.startsWith(month));
    const sales = rows.reduce((s, b) => s + b.lines.reduce((t, l) => t + l.item[3] * l.qty, 0), 0);
    const spent = expenses.filter(([day]) => day.startsWith(month)).reduce((s, e) => s + e[2], 0);
    logger.info({ month, bills: rows.length, salesRupees: Math.round(sales), spentRupees: spent }, 'planned');
  }
  logger.info({ shop: business.name, items: ITEMS.length, customers: CUSTOMERS.length, expenses: expenses.length, apply }, 'demo data');
  if (!apply) return;

  const masters = createMongoMasterStore();
  const invoices = createMongoInvoiceStore();
  const ledger = createMongoLedgerStore();
  const expenseStore = createMongoExpenseStore();

  const items = new Map<string, ItemRecord>();
  for (const [name, aliases, unit, rupees, stock, lowAt] of ITEMS) {
    const found = (await masters.listItems(businessId, { q: name, includeArchived: true, limit: 50, offset: 0 })).data;
    const item =
      found.find((i) => i.name === name) ??
      (await masters.createItem(businessId, {
        name,
        aliases,
        hsnSac: null,
        unit,
        ratePaise: rupees * 100,
        rateIncludesTax: true,
        gstRate: 0,
        trackStock: true,
        stockQty: thousandths(stock),
        lowStockAt: thousandths(lowAt),
      }));
    items.set(name, item);
  }
  const customerIds = new Map<string, string>();
  for (const [name, language] of CUSTOMERS) {
    const found = (await masters.listCustomers(businessId, { q: name, includeArchived: true, limit: 50, offset: 0 })).data;
    const customer =
      found.find((c) => c.name === name) ??
      (await masters.createCustomer(businessId, {
        name,
        whatsapp: null,
        gstin: null,
        stateCode: business.stateCode,
        address: null,
        language,
        remindersOff: false,
      }));
    customerIds.set(name, customer.id);
  }
  logger.info('items and customers are in');

  let made = 0;
  const payments: { date: string; run: () => Promise<void> }[] = [];
  for (const bill of bills) {
    const customerId = bill.customer ? (customerIds.get(bill.customer) ?? null) : null;
    const customer = customerId ? await masters.getCustomer(businessId, customerId) : null;
    const fields = buildDraft(
      business,
      {
        customerId,
        dueDate: addDays(bill.date, DEFAULT_DUE_DAYS),
        notes: null,
        lines: bill.lines.map(({ item: [name, , unit, rupees], qty }) => ({
          itemId: items.get(name)?.id ?? null,
          name,
          hsnSac: null,
          unit,
          qty: thousandths(qty),
          ratePaise: rupees * 100,
          rateIncludesTax: true,
          gstRate: 0,
          discount: null,
        })),
      },
      customer,
    );
    if (Array.isArray(fields)) throw new Error(`Bill ${bill.key}: ${fields[0]?.message ?? 'not valid'}`);
    const { invoice } = await invoices.createDraft(businessId, bill.key, fields);
    let issued = invoice;
    if (invoice.status === 'draft') {
      const saved = await invoices.issue(
        businessId,
        invoice.id,
        {
          ...fields,
          invoiceDate: bill.date,
          financialYear: financialYear(bill.date),
          seller: {
            name: business.name,
            address: business.address,
            stateCode: business.stateCode,
            gstType: business.gstType,
            gstin: business.gstin,
            phone: business.billPhone,
            line: business.billLine,
            style: business.billStyle,
          },
          prefix: business.invoicePrefix,
          language: customer?.language ?? business.language,
        },
        bill.at,
      );
      if (!saved) throw new Error(`Bill ${bill.key} could not be issued`);
      issued = saved;
      made++;
      if (made % 25 === 0) logger.info({ made, of: bills.length }, 'bills');
    }
    const { payment } = bill;
    if (!payment) continue;
    payments.push({
      date: payment.date,
      run: async () => {
        const amountPaise = Math.round((issued.totals.totalPaise * payment.part) / 100) * 100;
        const result = await ledger.record(businessId, `${bill.key}-paid`, {
          customerId: null,
          invoiceId: issued.id,
          kind: 'payment',
          amountPaise,
          date: payment.date,
          mode: payment.mode,
          note: null,
        });
        // A later run finds a bill paid already; that is not a problem.
        if ('error' in result && result.error !== 'too_much') throw new Error(`Payment for ${bill.key}: ${result.error}`);
      },
    });
  }
  for (const payment of payments.sort((a, b) => a.date.localeCompare(b.date))) await payment.run();
  logger.info({ made, payments: payments.length }, 'bills and payments are in');

  // Money owed from before the app, as a shop brings it over from its notebook.
  for (const [name, rupees] of [['Srinivas Reddy', 1850], ['Ramesh Yadav', 640]] as const) {
    const id = customerIds.get(name);
    if (id) await ledger.addUdhaar(businessId, id, `demo-udhaar-${name}`, { amountPaise: rupees * 100, date: FIRST_DAY, note: 'Old balance from the notebook' });
  }
  for (const [i, [date, vendor, rupees, category, mode, note]] of expenses.entries()) {
    await expenseStore.create(businessId, `demo-expense-${i}`, {
      date,
      vendor,
      amountPaise: rupees * 100,
      stockLines: [],
      gstPaise: 0,
      category,
      ownCategory: null,
      mode,
      note,
      captureId: null,
    });
  }
  // The goods bought filled the shelf again: what is left is counted, as an owner would (D32).
  for (const [name, , , , stock] of ITEMS) {
    const item = items.get(name);
    if (item) await masters.adjustStock(businessId, item.id, `demo-count-${today}-${item.id}`, { action: 'count', qty: thousandths(stock) });
  }
  logger.info('done');
}

const [businessId, flag] = process.argv.slice(2);
if (!businessId || !/^[0-9a-f]{24}$/.test(businessId)) {
  logger.error('Give the ID of the demo shop');
  process.exitCode = 1;
} else {
  try {
    await main(businessId, flag === '--apply');
  } finally {
    await disconnectMongo();
  }
}
