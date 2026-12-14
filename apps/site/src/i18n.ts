/** Site strings in English, Hindi and Telugu. `satisfies` makes a missing key a type error. */
export const langs = ['en', 'hi', 'te'] as const;
export type Lang = (typeof langs)[number];

export const langName: Record<Lang, string> = { en: 'English', hi: 'हिन्दी', te: 'తెలుగు' };

/** URL of a page in a language: English has no prefix (/privacy), others do (/hi/privacy). */
export function href(lang: Lang, page: '' | 'privacy' | 'terms'): string {
  const prefix = lang === 'en' ? '' : `/${lang}`;
  return page ? `${prefix}/${page}` : prefix || '/';
}

/** Astro static paths for a page built once per language. */
export const langPaths = () => langs.map((lang) => ({ params: { lang: lang === 'en' ? undefined : lang }, props: { lang } }));

type Section = { h: string; p: string };
type Legal = { title: string; updated: string; draft: string; sections: Section[] };

const en = {
  meta: {
    title: 'InvoicePal: speak the bill, send the invoice',
    description:
      'GST billing for shops and freelancers in India. Turn a voice note, a typed line or a photo of a bill into a GST-ready invoice.',
  },
  nav: {
    how: 'How it works', features: 'Features', languages: 'Languages', faq: 'FAQ', language: 'Language',
    theme: 'Switch light or dark theme', menu: 'Menu', signIn: 'Sign in', getStarted: 'Get started',
    skip: 'Skip to content', privacy: 'Privacy', terms: 'Terms',
  },
  hero: {
    badge: 'GST billing for shops and freelancers in India',
    title1: 'Speak the bill.', title2: 'Send the invoice.',
    body: 'InvoicePal turns a voice note, a typed line or a photo of a bill into a GST-ready invoice, shares it on WhatsApp and helps you remind your customer until they pay.',
    talk: 'Talk to it in', see: 'See how it works',
    note: 'You check every bill before it is sent. Nothing goes out on its own.',
  },
  demo: {
    listening: 'Listening · Hindi', draft: 'Draft invoice', rice: 'Rice (chawal) · 2 kg × ₹60',
    roundOff: 'Round off', total: 'Total', edit: 'Edit', confirm: 'Confirm & share',
  },
  highlights: ['GST-ready invoices', 'Share on WhatsApp', 'Keeps billing offline in the app'],
  how: {
    eyebrow: 'How it works', before: 'From what you say to ', hl: 'money in your account', after: ', in three steps.',
    steps: [
      { h: 'Speak or snap', p: 'Say the bill in your own words, type one line, or take a photo of a handwritten bill.' },
      { h: 'Check the draft', p: 'Items, rates and GST are filled in from your item list. Anything unsure is highlighted for you to fix.' },
      { h: 'Send and get paid', p: 'Share the invoice on WhatsApp. When a bill falls due, InvoicePal writes a polite reminder and you send it with one tap.' },
    ],
  },
  features: {
    eyebrow: 'Features', title: 'Everything a small business bill book needs.',
    groups: [
      { h: 'Billing', items: ['Invoice by voice, text or photo', 'GST-ready PDF in three languages', 'Customer and item lists'] },
      { h: 'Getting paid', items: ['Share on WhatsApp', 'One-tap payment reminders', 'Udhaar ledger for every customer'] },
      { h: 'Tracking money', items: ['Expense log that sorts itself', 'Monthly profit and tax summary', 'Low-stock and top-seller alerts'] },
      { h: 'Works everywhere', items: ['English, हिन्दी and తెలుగు', 'Phone, tablet and computer', 'Offline billing in the phone app'] },
    ],
  },
  audience: {
    shop: { eyebrow: 'Made for shop owners', h: 'Bill at the counter without typing.', p: 'Kirana, medical, hardware or mobile shop: speak the bill, see who owes you how much, and know which items are running low.' },
    freelancer: { eyebrow: 'Made for freelancers', h: 'Look professional. Get paid on time.', p: 'Designers, tutors, repair and service pros: proper GST invoices, reminders ready to send in one tap, and a monthly summary for your CA.' },
  },
  languages: { eyebrow: 'Languages', title: 'Your app in your language. ', hl: "Your customer's bill in theirs." },
  faq: {
    title: 'Questions',
    items: [
      { h: 'Do I need GST registration to use it?', p: 'No. Registered businesses get a Tax Invoice; unregistered and composition businesses get a Bill of Supply without GST.' },
      { h: 'Does my customer need to install anything?', p: 'No. They get a WhatsApp message with a link to view and download the invoice.' },
      { h: 'Will the AI send bills without asking me?', p: 'Never. The AI only prepares a draft. You check it and tap Confirm before anything is numbered or shared.' },
      { h: 'Does it work without internet?', p: 'The phone app keeps billing offline and syncs when you are back online. The website needs a connection.' },
    ],
  },
  cta: { h: 'Make your next bill by voice.', button: 'Get started' },
  privacy: {
    title: 'Privacy policy', updated: 'Last updated 14 December 2026',
    draft: 'Draft for the pilot. It will be reviewed before public launch.',
    sections: [
      { h: 'What we store', p: 'Your business details, your customers and items, your invoices, payments and expenses, and the voice notes and photos you use to make bills.' },
      { h: 'Where it is stored', p: 'Records are kept in MongoDB Atlas in Mumbai. Files such as invoice PDFs, voice notes and photos are kept in Backblaze B2 in the European Union. Sign-in is handled by Google through Firebase. If you turn on notifications, Firebase delivers them too; they never name a customer or an amount.' },
      { h: 'How AI is used', p: 'To turn a voice note, photo or line of text into a draft invoice, we may send it to speech and AI services (Groq, Cloudflare Workers AI, OpenRouter and Google Gemini). Customer phone numbers are never sent to them, and Google Gemini only receives text with names removed. The AI only prepares drafts; you confirm every bill.' },
      { h: 'What we never do', p: 'We do not sell your data or show ads. We do not message your customers ourselves: you send reminders from your own WhatsApp.' },
      { h: 'How long we keep it', p: 'You choose how long your bills are kept: 8 years, 10 years, or as long as you have an account. Paid and cancelled bills older than that are deleted for good; unpaid bills are never deleted. Everything else is kept until you delete your account.' },
      { h: 'Your choices', p: 'In Settings you can download all your records in one file, and delete your account. An account is deleted 30 days after you ask, and you can change your mind until then. Everything in your shop is then deleted for good, and your customers can no longer open their bills. Copies in our backups are gone within another 14 days.' },
    ],
  },
  terms: {
    title: 'Terms of use', updated: 'Last updated 10 December 2026',
    draft: 'Draft for the pilot. It will be reviewed before public launch.',
    sections: [
      { h: 'The service', p: 'InvoicePal helps you make invoices, track payments and expenses, and remind customers. It is free during the pilot.' },
      { h: 'You check every bill', p: 'The AI prepares drafts and can make mistakes. You are responsible for checking each invoice before you confirm it, and for your GST filing; ask your CA when unsure.' },
      { h: 'Fair use', p: 'Use InvoicePal only for your own business and only message your own customers. Do not use it to send spam or to break the law.' },
      { h: 'Your account', p: 'Keep your Google account secure. You own your data; we use it only to run the service.' },
      { h: 'Changes', p: 'The service may change during the pilot. When these terms change, we update them here and show the new date at the top.' },
    ],
  },
};

export type Strings = typeof en & { privacy: Legal; terms: Legal };

const hi: Strings = {
  meta: {
    title: 'InvoicePal: बिल बोलिए, इनवॉइस भेजिए',
    description: 'भारत की दुकानों और फ्रीलांसरों के लिए GST बिलिंग। वॉइस नोट, टाइप की हुई एक लाइन या बिल की फ़ोटो से GST-तैयार इनवॉइस बनाइए।',
  },
  nav: {
    how: 'यह कैसे काम करता है', features: 'सुविधाएँ', languages: 'भाषाएँ', faq: 'सवाल-जवाब', language: 'भाषा',
    theme: 'लाइट या डार्क थीम बदलें', menu: 'मेन्यू', signIn: 'साइन इन', getStarted: 'शुरू करें',
    skip: 'सीधे सामग्री पर जाएँ', privacy: 'गोपनीयता', terms: 'शर्तें',
  },
  hero: {
    badge: 'भारत की दुकानों और फ्रीलांसरों के लिए GST बिलिंग',
    title1: 'बिल बोलिए।', title2: 'इनवॉइस भेजिए।',
    body: 'InvoicePal वॉइस नोट, टाइप की हुई एक लाइन या बिल की फ़ोटो को GST-तैयार इनवॉइस में बदलता है, उसे WhatsApp पर शेयर करता है और पैसे मिलने तक ग्राहक को याद दिलाने में आपकी मदद करता है।',
    talk: 'अपनी भाषा में बात कीजिए:', see: 'देखिए यह कैसे काम करता है',
    note: 'हर बिल भेजने से पहले आप उसे जाँचते हैं। अपने-आप कुछ नहीं जाता।',
  },
  demo: {
    listening: 'सुन रहा है · हिन्दी', draft: 'ड्राफ़्ट इनवॉइस', rice: 'चावल · 2 kg × ₹60',
    roundOff: 'राउंड ऑफ़', total: 'कुल', edit: 'बदलें', confirm: 'पक्का करें और शेयर करें',
  },
  highlights: ['GST-तैयार इनवॉइस', 'WhatsApp पर शेयर करें', 'ऐप में बिना इंटरनेट भी बिलिंग'],
  how: {
    eyebrow: 'यह कैसे काम करता है', before: 'आपकी बात से ', hl: 'आपके खाते में पैसे', after: ' तक, तीन कदमों में।',
    steps: [
      { h: 'बोलिए या फ़ोटो लीजिए', p: 'बिल अपने शब्दों में बोलिए, एक लाइन टाइप कीजिए या हाथ से लिखे बिल की फ़ोटो लीजिए।' },
      { h: 'ड्राफ़्ट जाँचिए', p: 'सामान, रेट और GST आपकी आइटम सूची से भर दिए जाते हैं। जिस चीज़ पर शक हो, वह सुधारने के लिए हाइलाइट होती है।' },
      { h: 'भेजिए और पैसे पाइए', p: 'इनवॉइस WhatsApp पर शेयर कीजिए। बिल की तारीख आने पर InvoicePal एक विनम्र रिमाइंडर लिखता है और आप उसे एक टैप में भेजते हैं।' },
    ],
  },
  features: {
    eyebrow: 'सुविधाएँ', title: 'छोटे कारोबार की बिल बुक में जो चाहिए, सब कुछ।',
    groups: [
      { h: 'बिलिंग', items: ['आवाज़, टेक्स्ट या फ़ोटो से इनवॉइस', 'तीन भाषाओं में GST-तैयार PDF', 'ग्राहक और आइटम सूची'] },
      { h: 'पैसे वसूलना', items: ['WhatsApp पर शेयर', 'एक टैप में पेमेंट रिमाइंडर', 'हर ग्राहक का उधार खाता'] },
      { h: 'पैसों का हिसाब', items: ['खर्च का हिसाब जो अपने-आप छँटता है', 'महीने का मुनाफ़ा और टैक्स सारांश', 'कम स्टॉक और सबसे ज़्यादा बिकने वाले सामान की सूचना'] },
      { h: 'हर जगह चलता है', items: ['English, हिन्दी और తెలుగు', 'फ़ोन, टैबलेट और कंप्यूटर', 'फ़ोन ऐप में बिना इंटरनेट बिलिंग'] },
    ],
  },
  audience: {
    shop: { eyebrow: 'दुकानदारों के लिए', h: 'काउंटर पर बिना टाइप किए बिल बनाइए।', p: 'किराना, मेडिकल, हार्डवेयर या मोबाइल की दुकान: बिल बोलिए, देखिए किस पर कितना उधार है, और कौन-सा सामान खत्म होने वाला है।' },
    freelancer: { eyebrow: 'फ्रीलांसरों के लिए', h: 'प्रोफ़ेशनल दिखिए। समय पर पैसे पाइए।', p: 'डिज़ाइनर, ट्यूटर, रिपेयर और सर्विस वाले: सही GST इनवॉइस, एक टैप में भेजे जाने वाले रिमाइंडर, और आपके CA के लिए महीने का सारांश।' },
  },
  languages: { eyebrow: 'भाषाएँ', title: 'आपका ऐप आपकी भाषा में। ', hl: 'आपके ग्राहक का बिल उसकी भाषा में।' },
  faq: {
    title: 'सवाल',
    items: [
      { h: 'क्या इसके लिए GST रजिस्ट्रेशन ज़रूरी है?', p: 'नहीं। रजिस्टर्ड कारोबार को टैक्स इनवॉइस मिलता है; बिना रजिस्ट्रेशन वाले और कंपोज़िशन कारोबार को बिना GST का बिल ऑफ़ सप्लाई मिलता है।' },
      { h: 'क्या मेरे ग्राहक को कुछ इंस्टॉल करना होगा?', p: 'नहीं। उन्हें WhatsApp पर एक संदेश मिलता है, जिसमें इनवॉइस देखने और डाउनलोड करने का लिंक होता है।' },
      { h: 'क्या AI मुझसे पूछे बिना बिल भेज देगा?', p: 'कभी नहीं। AI सिर्फ़ ड्राफ़्ट तैयार करता है। आप उसे जाँचकर ‘पक्का करें’ दबाते हैं, तभी उसे नंबर मिलता है या वह शेयर होता है।' },
      { h: 'क्या यह बिना इंटरनेट के चलता है?', p: 'फ़ोन ऐप बिना इंटरनेट भी बिलिंग करता है और इंटरनेट आने पर सिंक कर लेता है। वेबसाइट के लिए इंटरनेट चाहिए।' },
    ],
  },
  cta: { h: 'अपना अगला बिल आवाज़ से बनाइए।', button: 'शुरू करें' },
  privacy: {
    title: 'गोपनीयता नीति', updated: 'आख़िरी बदलाव 14 दिसंबर 2026',
    draft: 'पायलट के लिए ड्राफ़्ट। सार्वजनिक लॉन्च से पहले इसकी समीक्षा होगी।',
    sections: [
      { h: 'हम क्या रखते हैं', p: 'आपके कारोबार की जानकारी, आपके ग्राहक और सामान, आपके इनवॉइस, भुगतान और खर्च, और बिल बनाने के लिए इस्तेमाल किए गए वॉइस नोट और फ़ोटो।' },
      { h: 'यह कहाँ रखा जाता है', p: 'रिकॉर्ड मुंबई में MongoDB Atlas में रखे जाते हैं। इनवॉइस PDF, वॉइस नोट और फ़ोटो जैसी फ़ाइलें यूरोपीय संघ (EU) में Backblaze B2 में रखी जाती हैं। साइन-इन Google, Firebase के ज़रिए संभालता है। आप सूचनाएँ चालू करें तो वे भी Firebase से आती हैं; उनमें ग्राहक का नाम या रकम कभी नहीं होती।' },
      { h: 'AI का इस्तेमाल कैसे होता है', p: 'वॉइस नोट, फ़ोटो या टेक्स्ट की लाइन को ड्राफ़्ट इनवॉइस में बदलने के लिए हम उसे स्पीच और AI सेवाओं (Groq, Cloudflare Workers AI, OpenRouter और Google Gemini) को भेज सकते हैं। ग्राहकों के फ़ोन नंबर उन्हें कभी नहीं भेजे जाते, और Google Gemini को सिर्फ़ नाम हटाया हुआ टेक्स्ट मिलता है। AI सिर्फ़ ड्राफ़्ट बनाता है; हर बिल आप पक्का करते हैं।' },
      { h: 'हम क्या कभी नहीं करते', p: 'हम आपका डेटा नहीं बेचते और विज्ञापन नहीं दिखाते। हम आपके ग्राहकों को खुद संदेश नहीं भेजते: रिमाइंडर आप अपने WhatsApp से भेजते हैं।' },
      { h: 'हम इसे कितने समय तक रखते हैं', p: 'आप चुनते हैं कि आपके बिल कितने समय तक रखे जाएँ: 8 साल, 10 साल, या जब तक आपका खाता है। उससे पुराने चुकाए गए और रद्द बिल हमेशा के लिए हटा दिए जाते हैं; बकाया बिल कभी नहीं हटते। बाकी सब कुछ तब तक रहता है जब तक आप अपना खाता नहीं हटाते।' },
      { h: 'आपके विकल्प', p: 'सेटिंग्स में आप अपने सारे रिकॉर्ड एक फ़ाइल में डाउनलोड कर सकते हैं और अपना खाता हटा सकते हैं। खाता आपके कहने के 30 दिन बाद हटता है, और तब तक आप अपना फ़ैसला बदल सकते हैं। उसके बाद आपकी दुकान का सारा डेटा हमेशा के लिए हट जाता है, और आपके ग्राहक अपने बिल नहीं खोल सकते। हमारे बैकअप की कॉपियाँ अगले 14 दिनों में हट जाती हैं।' },
    ],
  },
  terms: {
    title: 'इस्तेमाल की शर्तें', updated: 'आख़िरी बदलाव 10 दिसंबर 2026',
    draft: 'पायलट के लिए ड्राफ़्ट। सार्वजनिक लॉन्च से पहले इसकी समीक्षा होगी।',
    sections: [
      { h: 'सेवा', p: 'InvoicePal इनवॉइस बनाने, भुगतान और खर्च का हिसाब रखने और ग्राहकों को याद दिलाने में मदद करता है। पायलट के दौरान यह मुफ़्त है।' },
      { h: 'हर बिल आप जाँचते हैं', p: 'AI ड्राफ़्ट बनाता है और गलती कर सकता है। हर इनवॉइस पक्का करने से पहले उसे जाँचने और अपनी GST फ़ाइलिंग की ज़िम्मेदारी आपकी है; शक हो तो अपने CA से पूछिए।' },
      { h: 'सही इस्तेमाल', p: 'InvoicePal सिर्फ़ अपने कारोबार के लिए इस्तेमाल कीजिए और सिर्फ़ अपने ग्राहकों को संदेश भेजिए। स्पैम भेजने या कानून तोड़ने के लिए इसका इस्तेमाल न करें।' },
      { h: 'आपका खाता', p: 'अपना Google खाता सुरक्षित रखिए। आपका डेटा आपका है; हम उसे सिर्फ़ सेवा चलाने के लिए इस्तेमाल करते हैं।' },
      { h: 'बदलाव', p: 'पायलट के दौरान सेवा बदल सकती है। जब ये शर्तें बदलेंगी, हम इन्हें यहाँ अपडेट करेंगे और ऊपर नई तारीख दिखाएँगे।' },
    ],
  },
};

const te: Strings = {
  meta: {
    title: 'InvoicePal: బిల్లు చెప్పండి, ఇన్‌వాయిస్ పంపండి',
    description: 'భారతదేశంలోని దుకాణాలు, ఫ్రీలాన్సర్ల కోసం GST బిల్లింగ్. వాయిస్ నోట్, టైప్ చేసిన ఒక లైన్ లేదా బిల్లు ఫోటో నుంచి GST సిద్ధమైన ఇన్‌వాయిస్ తయారు చేయండి.',
  },
  nav: {
    how: 'ఇది ఎలా పనిచేస్తుంది', features: 'ఫీచర్లు', languages: 'భాషలు', faq: 'ప్రశ్నలు', language: 'భాష',
    theme: 'లైట్ లేదా డార్క్ థీమ్ మార్చండి', menu: 'మెనూ', signIn: 'సైన్ ఇన్', getStarted: 'ప్రారంభించండి',
    skip: 'నేరుగా విషయానికి వెళ్లండి', privacy: 'గోప్యత', terms: 'నిబంధనలు',
  },
  hero: {
    badge: 'భారతదేశంలోని దుకాణాలు, ఫ్రీలాన్సర్ల కోసం GST బిల్లింగ్',
    title1: 'బిల్లు చెప్పండి.', title2: 'ఇన్‌వాయిస్ పంపండి.',
    body: 'InvoicePal వాయిస్ నోట్, టైప్ చేసిన ఒక లైన్ లేదా బిల్లు ఫోటోను GST సిద్ధమైన ఇన్‌వాయిస్‌గా మారుస్తుంది, దాన్ని WhatsAppలో షేర్ చేస్తుంది, డబ్బు వచ్చే వరకు కస్టమర్‌కు గుర్తు చేయడంలో మీకు సహాయం చేస్తుంది.',
    talk: 'మీ భాషలో మాట్లాడండి:', see: 'ఇది ఎలా పనిచేస్తుందో చూడండి',
    note: 'ప్రతి బిల్లును పంపే ముందు మీరు సరిచూస్తారు. ఏదీ దానంతట అదే వెళ్లదు.',
  },
  demo: {
    listening: 'వింటోంది · హిందీ', draft: 'డ్రాఫ్ట్ ఇన్‌వాయిస్', rice: 'బియ్యం (chawal) · 2 kg × ₹60',
    roundOff: 'రౌండ్ ఆఫ్', total: 'మొత్తం', edit: 'మార్చండి', confirm: 'నిర్ధారించి షేర్ చేయండి',
  },
  highlights: ['GST సిద్ధమైన ఇన్‌వాయిస్‌లు', 'WhatsAppలో షేర్ చేయండి', 'యాప్‌లో ఇంటర్నెట్ లేకున్నా బిల్లింగ్'],
  how: {
    eyebrow: 'ఇది ఎలా పనిచేస్తుంది', before: 'మీరు చెప్పే మాట నుంచి ', hl: 'మీ ఖాతాలో డబ్బు', after: ' వరకు, మూడు దశల్లో.',
    steps: [
      { h: 'చెప్పండి లేదా ఫోటో తీయండి', p: 'బిల్లును మీ మాటల్లో చెప్పండి, ఒక లైన్ టైప్ చేయండి లేదా చేతితో రాసిన బిల్లు ఫోటో తీయండి.' },
      { h: 'డ్రాఫ్ట్ సరిచూడండి', p: 'వస్తువులు, ధరలు, GST మీ వస్తువుల జాబితా నుంచి నింపబడతాయి. సందేహం ఉన్నవి మీరు సరిచేయడానికి హైలైట్ అవుతాయి.' },
      { h: 'పంపండి, డబ్బు పొందండి', p: 'ఇన్‌వాయిస్‌ను WhatsAppలో షేర్ చేయండి. బిల్లు గడువు వచ్చినప్పుడు InvoicePal మర్యాదపూర్వక రిమైండర్ రాస్తుంది; మీరు ఒక్క ట్యాప్‌తో పంపుతారు.' },
    ],
  },
  features: {
    eyebrow: 'ఫీచర్లు', title: 'చిన్న వ్యాపార బిల్ బుక్‌కు కావలసినవన్నీ.',
    groups: [
      { h: 'బిల్లింగ్', items: ['వాయిస్, టెక్స్ట్ లేదా ఫోటోతో ఇన్‌వాయిస్', 'మూడు భాషల్లో GST సిద్ధమైన PDF', 'కస్టమర్లు, వస్తువుల జాబితాలు'] },
      { h: 'డబ్బు వసూలు', items: ['WhatsAppలో షేర్', 'ఒక్క ట్యాప్‌తో చెల్లింపు రిమైండర్లు', 'ప్రతి కస్టమర్‌కు అప్పు ఖాతా'] },
      { h: 'డబ్బు లెక్కలు', items: ['తనంతట తానే వర్గీకరించే ఖర్చుల లాగ్', 'నెలవారీ లాభం, పన్ను సారాంశం', 'తక్కువ స్టాక్, ఎక్కువగా అమ్ముడయ్యే వస్తువుల హెచ్చరికలు'] },
      { h: 'ఎక్కడైనా పనిచేస్తుంది', items: ['English, हिन्दी, తెలుగు', 'ఫోన్, టాబ్లెట్, కంప్యూటర్', 'ఫోన్ యాప్‌లో ఇంటర్నెట్ లేకున్నా బిల్లింగ్'] },
    ],
  },
  audience: {
    shop: { eyebrow: 'దుకాణదారుల కోసం', h: 'టైప్ చేయకుండానే కౌంటర్ దగ్గర బిల్లు.', p: 'కిరాణా, మెడికల్, హార్డ్‌వేర్ లేదా మొబైల్ షాప్: బిల్లు చెప్పండి, ఎవరు ఎంత బాకీ ఉన్నారో చూడండి, ఏ వస్తువులు అయిపోతున్నాయో తెలుసుకోండి.' },
    freelancer: { eyebrow: 'ఫ్రీలాన్సర్ల కోసం', h: 'ప్రొఫెషనల్‌గా కనిపించండి. సమయానికి డబ్బు పొందండి.', p: 'డిజైనర్లు, ట్యూటర్లు, రిపేర్, సర్వీస్ నిపుణులు: సరైన GST ఇన్‌వాయిస్‌లు, ఒక్క ట్యాప్‌తో పంపే రిమైండర్లు, మీ CA కోసం నెలవారీ సారాంశం.' },
  },
  languages: { eyebrow: 'భాషలు', title: 'మీ యాప్ మీ భాషలో. ', hl: 'మీ కస్టమర్ బిల్లు వారి భాషలో.' },
  faq: {
    title: 'ప్రశ్నలు',
    items: [
      { h: 'దీన్ని వాడటానికి GST రిజిస్ట్రేషన్ అవసరమా?', p: 'అవసరం లేదు. రిజిస్టర్ అయిన వ్యాపారాలకు టాక్స్ ఇన్‌వాయిస్ వస్తుంది; రిజిస్టర్ కాని, కంపోజిషన్ వ్యాపారాలకు GST లేని బిల్ ఆఫ్ సప్లై వస్తుంది.' },
      { h: 'నా కస్టమర్ ఏదైనా ఇన్‌స్టాల్ చేయాలా?', p: 'అవసరం లేదు. వారికి ఇన్‌వాయిస్ చూడటానికి, డౌన్‌లోడ్ చేయడానికి లింక్‌తో WhatsApp సందేశం వస్తుంది.' },
      { h: 'AI నన్ను అడగకుండా బిల్లులు పంపుతుందా?', p: 'ఎప్పటికీ పంపదు. AI కేవలం డ్రాఫ్ట్ తయారు చేస్తుంది. మీరు సరిచూసి ‘నిర్ధారించు’ నొక్కిన తర్వాతే దానికి నంబర్ వస్తుంది లేదా షేర్ అవుతుంది.' },
      { h: 'ఇంటర్నెట్ లేకుండా పనిచేస్తుందా?', p: 'ఫోన్ యాప్ ఇంటర్నెట్ లేకున్నా బిల్లింగ్ చేస్తుంది, మళ్లీ ఆన్‌లైన్ అయినప్పుడు సింక్ చేస్తుంది. వెబ్‌సైట్‌కు ఇంటర్నెట్ అవసరం.' },
    ],
  },
  cta: { h: 'మీ తర్వాతి బిల్లును మాటతో చేయండి.', button: 'ప్రారంభించండి' },
  privacy: {
    title: 'గోప్యతా విధానం', updated: 'చివరి మార్పు 14 డిసెంబర్ 2026',
    draft: 'పైలట్ కోసం డ్రాఫ్ట్. పబ్లిక్ లాంచ్‌కు ముందు దీన్ని సమీక్షిస్తాం.',
    sections: [
      { h: 'మేము ఏమి నిల్వ చేస్తాం', p: 'మీ వ్యాపార వివరాలు, మీ కస్టమర్లు, వస్తువులు, మీ ఇన్‌వాయిస్‌లు, చెల్లింపులు, ఖర్చులు, బిల్లులు చేయడానికి మీరు వాడే వాయిస్ నోట్లు, ఫోటోలు.' },
      { h: 'ఎక్కడ నిల్వ చేస్తాం', p: 'రికార్డులు ముంబైలోని MongoDB Atlasలో ఉంటాయి. ఇన్‌వాయిస్ PDFలు, వాయిస్ నోట్లు, ఫోటోల వంటి ఫైళ్లు యూరోపియన్ యూనియన్ (EU)లోని Backblaze B2లో ఉంటాయి. సైన్-ఇన్‌ను Google, Firebase ద్వారా నిర్వహిస్తుంది. మీరు నోటిఫికేషన్లు ఆన్ చేస్తే అవి కూడా Firebase ద్వారానే వస్తాయి; వాటిలో కస్టమర్ పేరు, మొత్తం ఎప్పుడూ ఉండవు.' },
      { h: 'AIని ఎలా వాడతాం', p: 'వాయిస్ నోట్, ఫోటో లేదా టెక్స్ట్ లైన్‌ను డ్రాఫ్ట్ ఇన్‌వాయిస్‌గా మార్చడానికి దాన్ని స్పీచ్, AI సేవలకు (Groq, Cloudflare Workers AI, OpenRouter, Google Gemini) పంపవచ్చు. కస్టమర్ల ఫోన్ నంబర్లు వాటికి ఎప్పుడూ పంపం, Google Geminiకి పేర్లు తీసేసిన టెక్స్ట్ మాత్రమే వెళ్తుంది. AI డ్రాఫ్ట్‌లు మాత్రమే తయారు చేస్తుంది; ప్రతి బిల్లును మీరే నిర్ధారిస్తారు.' },
      { h: 'మేము ఎప్పుడూ చేయనివి', p: 'మీ డేటాను అమ్మం, ప్రకటనలు చూపం. మీ కస్టమర్లకు మేమే సందేశాలు పంపం: రిమైండర్లను మీరు మీ WhatsApp నుంచి పంపుతారు.' },
      { h: 'ఎంతకాలం ఉంచుతాము', p: 'మీ బిల్లులను ఎంతకాలం ఉంచాలో మీరే ఎంచుకుంటారు: 8 సంవత్సరాలు, 10 సంవత్సరాలు, లేదా మీ ఖాతా ఉన్నంత వరకు. అంతకంటే పాతవైన, డబ్బు వచ్చిన లేదా రద్దు చేసిన బిల్లులు శాశ్వతంగా తొలగిపోతాయి; బాకీ ఉన్న బిల్లులు ఎప్పుడూ తొలగవు. మిగతావన్నీ మీరు ఖాతా తొలగించే వరకు ఉంటాయి.' },
      { h: 'మీ ఎంపికలు', p: 'సెట్టింగ్‌లలో మీ రికార్డులన్నీ ఒకే ఫైల్‌గా డౌన్‌లోడ్ చేసుకోవచ్చు, మీ ఖాతాను తొలగించవచ్చు. మీరు కోరిన 30 రోజుల తర్వాత ఖాతా తొలగిపోతుంది; అప్పటి వరకు మీ నిర్ణయం మార్చుకోవచ్చు. ఆ తర్వాత మీ దుకాణం డేటా అంతా శాశ్వతంగా తొలగిపోతుంది, మీ కస్టమర్లు తమ బిల్లులను తెరవలేరు. మా బ్యాకప్‌లలోని కాపీలు ఆ తర్వాత 14 రోజుల్లో పోతాయి.' },
    ],
  },
  terms: {
    title: 'వినియోగ నిబంధనలు', updated: 'చివరి మార్పు 10 డిసెంబర్ 2026',
    draft: 'పైలట్ కోసం డ్రాఫ్ట్. పబ్లిక్ లాంచ్‌కు ముందు దీన్ని సమీక్షిస్తాం.',
    sections: [
      { h: 'సేవ', p: 'InvoicePal ఇన్‌వాయిస్‌లు తయారు చేయడానికి, చెల్లింపులు, ఖర్చులు లెక్కించడానికి, కస్టమర్లకు గుర్తు చేయడానికి సహాయపడుతుంది. పైలట్ సమయంలో ఇది ఉచితం.' },
      { h: 'ప్రతి బిల్లును మీరు సరిచూస్తారు', p: 'AI డ్రాఫ్ట్‌లు తయారు చేస్తుంది, పొరపాట్లు చేయవచ్చు. ప్రతి ఇన్‌వాయిస్‌ను నిర్ధారించే ముందు సరిచూడటం, మీ GST ఫైలింగ్ మీ బాధ్యత; సందేహం ఉంటే మీ CAని అడగండి.' },
      { h: 'సరైన వినియోగం', p: 'InvoicePalను మీ సొంత వ్యాపారానికి మాత్రమే వాడండి, మీ కస్టమర్లకు మాత్రమే సందేశాలు పంపండి. స్పామ్ పంపడానికి లేదా చట్టాన్ని ఉల్లంఘించడానికి వాడకండి.' },
      { h: 'మీ ఖాతా', p: 'మీ Google ఖాతాను సురక్షితంగా ఉంచుకోండి. మీ డేటా మీదే; సేవను నడపడానికి మాత్రమే దాన్ని వాడతాం.' },
      { h: 'మార్పులు', p: 'పైలట్ సమయంలో సేవ మారవచ్చు. ఈ నిబంధనలు మారినప్పుడు ఇక్కడ అప్‌డేట్ చేసి, పైన కొత్త తేదీ చూపిస్తాం.' },
    ],
  },
};

export const strings: Record<Lang, Strings> = { en, hi, te };
