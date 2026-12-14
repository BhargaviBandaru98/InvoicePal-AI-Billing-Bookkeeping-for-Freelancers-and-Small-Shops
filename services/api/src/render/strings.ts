import type { Lang } from './names.js';

/**
 * Every label on the customer's invoice page and PDF, and the WhatsApp message, in the three languages
 * (FR-8.1). Placeholders in braces are filled by `fill`. The Hindi and Telugu text needs the same
 * native-speaker check as the app's strings; the legal lines also need the CA's (docs/gst-invoice-fields.md).
 */
const STRINGS = {
  taxInvoice: { en: 'Tax Invoice', hi: 'टैक्स इनवॉइस', te: 'టాక్స్ ఇన్వాయిస్' },
  billOfSupply: { en: 'Bill of Supply', hi: 'बिल ऑफ़ सप्लाई', te: 'బిల్ ఆఫ్ సప్లై' },
  // A shop with no GST number: GST law's bill of supply is only for registered shops (D28).
  bill: { en: 'Bill', hi: 'बिल', te: 'బిల్' },
  phone: { en: 'Phone', hi: 'फ़ोन', te: 'ఫోన్' },
  composition: {
    en: 'Composition taxable person, not eligible to collect tax on supplies',
    hi: 'कंपोज़िशन करदाता, आपूर्ति पर कर वसूलने के पात्र नहीं',
    te: 'కంపోజిషన్ పన్ను చెల్లింపుదారు, సరఫరాలపై పన్ను వసూలు చేయడానికి అర్హులు కారు',
  },
  invoiceNo: { en: 'Invoice no.', hi: 'बिल नं.', te: 'బిల్ నం.' },
  invoiceDate: { en: 'Date', hi: 'तारीख', te: 'తేదీ' },
  dueDate: { en: 'Due date', hi: 'भुगतान की तारीख', te: 'చెల్లింపు తేదీ' },
  placeOfSupply: { en: 'Place of supply', hi: 'आपूर्ति का स्थान', te: 'సరఫరా స్థలం' },
  reverseCharge: { en: 'Reverse charge: No', hi: 'रिवर्स चार्ज: नहीं', te: 'రివర్స్ ఛార్జ్: లేదు' },
  billTo: { en: 'Bill to', hi: 'ग्राहक', te: 'కస్టమర్' },
  walkIn: { en: 'Walk-in customer', hi: 'नकद ग्राहक', te: 'నగదు కస్టమర్' },
  state: { en: 'State', hi: 'राज्य', te: 'రాష్ట్రం' },
  colItem: { en: 'Item', hi: 'सामान', te: 'వస్తువు' },
  colHsn: { en: 'HSN/SAC', hi: 'HSN/SAC', te: 'HSN/SAC' },
  colQty: { en: 'Qty', hi: 'मात्रा', te: 'పరిమాణం' },
  colRate: { en: 'Rate', hi: 'दाम', te: 'ధర' },
  colDiscount: { en: 'Discount', hi: 'छूट', te: 'తగ్గింపు' },
  colTaxable: { en: 'Taxable value', hi: 'कर योग्य मूल्य', te: 'పన్ను విధించదగిన విలువ' },
  colGst: { en: 'GST', hi: 'GST', te: 'GST' },
  colAmount: { en: 'Amount', hi: 'रकम', te: 'విలువ' },
  taxableValue: { en: 'Taxable value', hi: 'कर योग्य मूल्य', te: 'పన్ను విధించదగిన విలువ' },
  roundOff: { en: 'Round off', hi: 'राउंड ऑफ़', te: 'రౌండ్ ఆఫ్' },
  total: { en: 'Total', hi: 'कुल', te: 'మొత్తం' },
  amountDue: { en: 'Amount due', hi: 'बकाया रकम', te: 'చెల్లించాల్సిన మొత్తం' },
  amountPaid: { en: 'Amount paid', hi: 'भुगतान हो चुका', te: 'చెల్లించిన మొత్తం' },
  note: { en: 'Note', hi: 'नोट', te: 'నోట్' },
  forShop: { en: 'For {shop}', hi: '{shop} के लिए', te: '{shop} తరఫున' },
  signatory: { en: 'Authorised signatory', hi: 'अधिकृत हस्ताक्षरकर्ता', te: 'అధీకృత సంతకందారు' },
  computerGenerated: {
    en: 'This is a computer-generated invoice.',
    hi: 'यह कंप्यूटर से बना बिल है।',
    te: 'ఇది కంప్యూటర్‌లో తయారైన బిల్.',
  },
  cancelledStamp: { en: 'CANCELLED', hi: 'रद्द', te: 'రద్దు' },
  cancelledBanner: {
    en: 'This bill was cancelled on {date}. Do not pay it.',
    hi: 'यह बिल {date} को रद्द हो गया। इसका भुगतान न करें।',
    te: 'ఈ బిల్ {date}న రద్దయింది. దీనికి చెల్లించవద్దు.',
  },
  downloadPdf: { en: 'Download PDF', hi: 'PDF डाउनलोड करें', te: 'PDF డౌన్‌లోడ్ చేయండి' },
  preparing: {
    en: 'Your PDF is being made. This page will refresh in a few seconds.',
    hi: 'आपकी PDF बन रही है। यह पेज कुछ सेकंड में अपने आप खुल जाएगा।',
    te: 'మీ PDF తయారవుతోంది. ఈ పేజీ కొన్ని సెకన్లలో మళ్లీ తెరుచుకుంటుంది.',
  },
  backToBill: { en: 'Back to the bill', hi: 'बिल पर वापस', te: 'బిల్‌కు తిరిగి' },
  notFound: { en: 'This bill link is not valid.', hi: 'यह बिल लिंक सही नहीं है।', te: 'ఈ బిల్ లింక్ సరైనది కాదు.' },
  tooMany: {
    en: 'Too many requests. Please try again in a minute.',
    hi: 'बहुत ज़्यादा अनुरोध। एक मिनट बाद फिर कोशिश करें।',
    te: 'చాలా ఎక్కువ అభ్యర్థనలు. ఒక నిమిషం తర్వాత మళ్లీ ప్రయత్నించండి.',
  },
  pageTitle: { en: 'Bill {number} from {shop}', hi: '{shop} का बिल {number}', te: '{shop} నుండి బిల్ {number}' },
  shareMessage: {
    en: '{shop}: bill {number} for {amount}, due {date}. View and download: {url}',
    hi: '{shop}: बिल {number}, रकम {amount}, {date} तक देय। देखें और डाउनलोड करें: {url}',
    te: '{shop}: బిల్ {number}, మొత్తం {amount}, {date} లోపు చెల్లించాలి. చూడండి, డౌన్‌లోడ్ చేయండి: {url}',
  },
  statementMessage: {
    en: '{shop}: you have {amount} to pay, unpaid since {date}.',
    hi: '{shop}: आपको {amount} चुकाने हैं, {date} से बकाया।',
    te: '{shop}: మీరు {amount} చెల్లించాలి, {date} నుండి బాకీ ఉంది.',
  },
  statementBills: { en: 'Unpaid bills:', hi: 'बकाया बिल:', te: 'చెల్లించని బిల్లులు:' },
  // Payment reminders (D25). The amount is what is still to pay.
  reminderBefore: {
    en: '{shop}: a reminder that {amount} on bill {number} is due on {date}. View the bill: {url}',
    hi: '{shop}: याद दिला दें, बिल {number} के {amount} {date} तक देने हैं। बिल देखें: {url}',
    te: '{shop}: గుర్తు చేస్తున్నాం, బిల్ {number} మొత్తం {amount}, {date} లోపు చెల్లించాలి. బిల్ చూడండి: {url}',
  },
  reminderToday: {
    en: '{shop}: {amount} on bill {number} is due today. View the bill: {url}',
    hi: '{shop}: बिल {number} के {amount} आज देने हैं। बिल देखें: {url}',
    te: '{shop}: బిల్ {number} మొత్తం {amount} ఈ రోజు చెల్లించాలి. బిల్ చూడండి: {url}',
  },
  reminderLate: {
    en: '{shop}: {amount} on bill {number} was due on {date} and is still unpaid. Please pay soon. If you have already paid, please ignore this message. View the bill: {url}',
    hi: '{shop}: बिल {number} के {amount} {date} तक देने थे और अभी बाकी हैं। कृपया जल्द भुगतान करें। भुगतान कर दिया हो तो इस संदेश को अनदेखा करें। बिल देखें: {url}',
    te: '{shop}: బిల్ {number} మొత్తం {amount}, {date} లోపు చెల్లించాలి, ఇంకా బాకీ ఉంది. దయచేసి త్వరగా చెల్లించండి. ఇప్పటికే చెల్లించి ఉంటే ఈ సందేశాన్ని పట్టించుకోకండి. బిల్ చూడండి: {url}',
  },
  // What the owner is told each morning (D26). It names nobody: it shows on a locked screen.
  notifyTitle: {
    en: 'Reminders to send: {count}',
    hi: 'भेजने के लिए रिमाइंडर: {count}',
    te: 'పంపాల్సిన రిమైండర్లు: {count}',
  },
  notifyBody: {
    en: 'Tap to ask for payment on WhatsApp.',
    hi: 'WhatsApp पर भुगतान माँगने के लिए टैप करें।',
    te: 'WhatsAppలో చెల్లింపు అడగడానికి ట్యాప్ చేయండి.',
  },
  // The monthly summary's PDF and CSV (FR-7.3, D33).
  reportTitle: { en: 'Monthly summary', hi: 'महीने का सारांश', te: 'నెల సారాంశం' },
  reportNotReturn: {
    en: 'This is a summary of what was entered in InvoicePal, not a GST return. Cancelled bills are left out.',
    hi: 'यह InvoicePal में दर्ज जानकारी का सारांश है, GST रिटर्न नहीं। रद्द किए गए बिल शामिल नहीं हैं।',
    te: 'ఇది InvoicePalలో నమోదు చేసిన వివరాల సారాంశం, GST రిటర్న్ కాదు. రద్దు చేసిన బిల్లులు చేర్చలేదు.',
  },
  reportAmount: { en: 'Amount (₹)', hi: 'रकम (₹)', te: 'మొత్తం (₹)' },
  reportSales: { en: 'Sales', hi: 'बिक्री', te: 'అమ్మకాలు' },
  reportBills: { en: 'Number of bills', hi: 'बिलों की संख्या', te: 'బిల్లుల సంఖ్య' },
  reportSalesBeforeGst: { en: 'Sales before GST', hi: 'GST से पहले की बिक्री', te: 'GSTకి ముందు అమ్మకాలు' },
  reportGst: { en: 'GST collected', hi: 'वसूला गया GST', te: 'వసూలు చేసిన GST' },
  reportExpenses: { en: 'Expenses', hi: 'ख़र्च', te: 'ఖర్చులు' },
  reportExpensesTotal: { en: 'Total paid', hi: 'कुल भुगतान', te: 'మొత్తం చెల్లింపు' },
  reportExpensesGst: { en: 'GST included in it', hi: 'इसमें शामिल GST', te: 'అందులో ఉన్న GST' },
  reportExpensesBeforeGst: { en: 'Expenses before GST', hi: 'GST से पहले का ख़र्च', te: 'GSTకి ముందు ఖర్చులు' },
  reportProfit: { en: 'Profit', hi: 'मुनाफ़ा', te: 'లాభం' },
  reportLoss: { en: 'Loss', hi: 'घाटा', te: 'నష్టం' },
  reportHowBeforeGst: {
    en: 'Sales less expenses, both before GST.',
    hi: 'बिक्री में से ख़र्च घटाकर, दोनों GST से पहले।',
    te: 'అమ్మకాల నుండి ఖర్చులు తీసివేసి, రెండూ GSTకి ముందు.',
  },
  reportHowNoGst: {
    en: 'Sales less everything paid. The shop charged no GST, so the GST it paid is a cost.',
    hi: 'बिक्री में से पूरा भुगतान घटाकर। दुकान ने GST नहीं लिया, इसलिए चुकाया गया GST भी ख़र्च है।',
    te: 'అమ్మకాల నుండి చెల్లించినదంతా తీసివేసి. దుకాణం GST వసూలు చేయలేదు, కాబట్టి చెల్లించిన GST కూడా ఖర్చే.',
  },
  category_stock_purchase: { en: 'Stock purchase', hi: 'माल की ख़रीद', te: 'సరుకు కొనుగోలు' },
  category_rent: { en: 'Rent', hi: 'किराया', te: 'అద్దె' },
  category_utilities: { en: 'Electricity and utilities', hi: 'बिजली, पानी आदि', te: 'కరెంటు, నీరు మొదలైనవి' },
  category_salaries: { en: 'Salaries', hi: 'वेतन', te: 'జీతాలు' },
  category_transport: { en: 'Transport', hi: 'ढुलाई और सफ़र', te: 'రవాణా' },
  category_supplies: { en: 'Supplies', hi: 'दुकान का सामान', te: 'దుకాణ సామగ్రి' },
  category_repairs: { en: 'Repairs', hi: 'मरम्मत', te: 'మరమ్మతులు' },
  category_other: { en: 'Other', hi: 'अन्य', te: 'ఇతర' },
  statementMore: { en: 'and {count} more', hi: 'और {count} बिल', te: 'మరో {count} బిల్లులు' },
} as const satisfies Record<string, Record<Lang, string>>;

export type StringKey = keyof typeof STRINGS;

export const LANGUAGE_NAMES: Record<Lang, string> = { en: 'English', hi: 'हिन्दी', te: 'తెలుగు' };

export function t(lang: Lang, key: StringKey, values: Record<string, string> = {}): string {
  return STRINGS[key][lang].replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}
