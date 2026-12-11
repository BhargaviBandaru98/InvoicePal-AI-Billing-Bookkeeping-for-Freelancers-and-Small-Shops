// Generated from apps/app/lib/domain/states.dart and the app's ARB unit names; test/unit/render.test.ts
// fails if they drift apart. Names need the same native-speaker check as the app's.
import type { StateCode } from '../domain/gst.js';
import type { Unit } from '../data/masters.js';

export const LANGS = ['en', 'hi', 'te'] as const;
export type Lang = (typeof LANGS)[number];

export const UNIT_NAMES: Record<Unit, Record<Lang, string>> = {
  PCS: { en: 'pcs', hi: 'पीस', te: 'ముక్కలు' },
  KGS: { en: 'kg', hi: 'किलो', te: 'కిలో' },
  GMS: { en: 'g', hi: 'ग्राम', te: 'గ్రాము' },
  QTL: { en: 'quintal', hi: 'क्विंटल', te: 'క్వింటాల్' },
  LTR: { en: 'litre', hi: 'लीटर', te: 'లీటరు' },
  MLT: { en: 'ml', hi: 'मि.ली.', te: 'మి.లీ.' },
  MTR: { en: 'metre', hi: 'मीटर', te: 'మీటరు' },
  BOX: { en: 'box', hi: 'डिब्बा', te: 'డబ్బా' },
  PAC: { en: 'pack', hi: 'पैकेट', te: 'ప్యాకెట్' },
  DOZ: { en: 'dozen', hi: 'दर्जन', te: 'డజను' },
  BAG: { en: 'bag', hi: 'बोरी', te: 'బస్తా' },
  BTL: { en: 'bottle', hi: 'बोतल', te: 'సీసా' },
  SET: { en: 'set', hi: 'सेट', te: 'సెట్' },
  PRS: { en: 'pair', hi: 'जोड़ी', te: 'జత' },
  OTH: { en: 'other / service', hi: 'अन्य / सेवा', te: 'ఇతర / సేవ' },
};

export const STATE_NAMES: Record<StateCode, Record<Lang, string>> = {
  '01': { en: 'Jammu and Kashmir', hi: 'जम्मू और कश्मीर', te: 'జమ్మూ కాశ్మీర్' },
  '02': { en: 'Himachal Pradesh', hi: 'हिमाचल प्रदेश', te: 'హిమాచల్ ప్రదేశ్' },
  '03': { en: 'Punjab', hi: 'पंजाब', te: 'పంజాబ్' },
  '04': { en: 'Chandigarh', hi: 'चंडीगढ़', te: 'చండీగఢ్' },
  '05': { en: 'Uttarakhand', hi: 'उत्तराखंड', te: 'ఉత్తరాఖండ్' },
  '06': { en: 'Haryana', hi: 'हरियाणा', te: 'హర్యానా' },
  '07': { en: 'Delhi', hi: 'दिल्ली', te: 'ఢిల్లీ' },
  '08': { en: 'Rajasthan', hi: 'राजस्थान', te: 'రాజస్థాన్' },
  '09': { en: 'Uttar Pradesh', hi: 'उत्तर प्रदेश', te: 'ఉత్తర ప్రదేశ్' },
  '10': { en: 'Bihar', hi: 'बिहार', te: 'బీహార్' },
  '11': { en: 'Sikkim', hi: 'सिक्किम', te: 'సిక్కిం' },
  '12': { en: 'Arunachal Pradesh', hi: 'अरुणाचल प्रदेश', te: 'అరుణాచల్ ప్రదేశ్' },
  '13': { en: 'Nagaland', hi: 'नागालैंड', te: 'నాగాలాండ్' },
  '14': { en: 'Manipur', hi: 'मणिपुर', te: 'మణిపూర్' },
  '15': { en: 'Mizoram', hi: 'मिज़ोरम', te: 'మిజోరం' },
  '16': { en: 'Tripura', hi: 'त्रिपुरा', te: 'త్రిపుర' },
  '17': { en: 'Meghalaya', hi: 'मेघालय', te: 'మేఘాలయ' },
  '18': { en: 'Assam', hi: 'असम', te: 'అస్సాం' },
  '19': { en: 'West Bengal', hi: 'पश्चिम बंगाल', te: 'పశ్చిమ బెంగాల్' },
  '20': { en: 'Jharkhand', hi: 'झारखंड', te: 'జార్ఖండ్' },
  '21': { en: 'Odisha', hi: 'ओडिशा', te: 'ఒడిశా' },
  '22': { en: 'Chhattisgarh', hi: 'छत्तीसगढ़', te: 'ఛత్తీస్‌గఢ్' },
  '23': { en: 'Madhya Pradesh', hi: 'मध्य प्रदेश', te: 'మధ్యప్రదేశ్' },
  '24': { en: 'Gujarat', hi: 'गुजरात', te: 'గుజరాత్' },
  '26': {
    en: 'Dadra and Nagar Haveli and Daman and Diu',
    hi: 'दादरा और नगर हवेली और दमन और दीव',
    te: 'దాద్రా నగర్ హవేలీ, డామన్ డయ్యూ',
  },
  '27': { en: 'Maharashtra', hi: 'महाराष्ट्र', te: 'మహారాష్ట్ర' },
  '29': { en: 'Karnataka', hi: 'कर्नाटक', te: 'కర్ణాటక' },
  '30': { en: 'Goa', hi: 'गोवा', te: 'గోవా' },
  '31': { en: 'Lakshadweep', hi: 'लक्षद्वीप', te: 'లక్షద్వీప్' },
  '32': { en: 'Kerala', hi: 'केरल', te: 'కేరళ' },
  '33': { en: 'Tamil Nadu', hi: 'तमिलनाडु', te: 'తమిళనాడు' },
  '34': { en: 'Puducherry', hi: 'पुडुचेरी', te: 'పుదుచ్చేరి' },
  '35': { en: 'Andaman and Nicobar Islands', hi: 'अंडमान और निकोबार द्वीपसमूह', te: 'అండమాన్ నికోబార్ దీవులు' },
  '36': { en: 'Telangana', hi: 'तेलंगाना', te: 'తెలంగాణ' },
  '37': { en: 'Andhra Pradesh', hi: 'आंध्र प्रदेश', te: 'ఆంధ్రప్రదేశ్' },
  '38': { en: 'Ladakh', hi: 'लद्दाख', te: 'లడఖ్' },
  '97': { en: 'Other Territory', hi: 'अन्य क्षेत्र', te: 'ఇతర ప్రాంతం' },
};
