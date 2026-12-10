/// GST state codes with each state's name in English, Hindi and Telugu, in code order.
/// The codes match StateCode in packages/contract/openapi.yaml. Names need a native-speaker check.
typedef IndianState = ({String code, String en, String hi, String te});

const List<IndianState> indianStates = [
  (code: '01', en: 'Jammu and Kashmir', hi: 'जम्मू और कश्मीर', te: 'జమ్మూ కాశ్మీర్'),
  (code: '02', en: 'Himachal Pradesh', hi: 'हिमाचल प्रदेश', te: 'హిమాచల్ ప్రదేశ్'),
  (code: '03', en: 'Punjab', hi: 'पंजाब', te: 'పంజాబ్'),
  (code: '04', en: 'Chandigarh', hi: 'चंडीगढ़', te: 'చండీగఢ్'),
  (code: '05', en: 'Uttarakhand', hi: 'उत्तराखंड', te: 'ఉత్తరాఖండ్'),
  (code: '06', en: 'Haryana', hi: 'हरियाणा', te: 'హర్యానా'),
  (code: '07', en: 'Delhi', hi: 'दिल्ली', te: 'ఢిల్లీ'),
  (code: '08', en: 'Rajasthan', hi: 'राजस्थान', te: 'రాజస్థాన్'),
  (code: '09', en: 'Uttar Pradesh', hi: 'उत्तर प्रदेश', te: 'ఉత్తర ప్రదేశ్'),
  (code: '10', en: 'Bihar', hi: 'बिहार', te: 'బీహార్'),
  (code: '11', en: 'Sikkim', hi: 'सिक्किम', te: 'సిక్కిం'),
  (code: '12', en: 'Arunachal Pradesh', hi: 'अरुणाचल प्रदेश', te: 'అరుణాచల్ ప్రదేశ్'),
  (code: '13', en: 'Nagaland', hi: 'नागालैंड', te: 'నాగాలాండ్'),
  (code: '14', en: 'Manipur', hi: 'मणिपुर', te: 'మణిపూర్'),
  (code: '15', en: 'Mizoram', hi: 'मिज़ोरम', te: 'మిజోరం'),
  (code: '16', en: 'Tripura', hi: 'त्रिपुरा', te: 'త్రిపుర'),
  (code: '17', en: 'Meghalaya', hi: 'मेघालय', te: 'మేఘాలయ'),
  (code: '18', en: 'Assam', hi: 'असम', te: 'అస్సాం'),
  (code: '19', en: 'West Bengal', hi: 'पश्चिम बंगाल', te: 'పశ్చిమ బెంగాల్'),
  (code: '20', en: 'Jharkhand', hi: 'झारखंड', te: 'జార్ఖండ్'),
  (code: '21', en: 'Odisha', hi: 'ओडिशा', te: 'ఒడిశా'),
  (code: '22', en: 'Chhattisgarh', hi: 'छत्तीसगढ़', te: 'ఛత్తీస్‌గఢ్'),
  (code: '23', en: 'Madhya Pradesh', hi: 'मध्य प्रदेश', te: 'మధ్యప్రదేశ్'),
  (code: '24', en: 'Gujarat', hi: 'गुजरात', te: 'గుజరాత్'),
  (
    code: '26',
    en: 'Dadra and Nagar Haveli and Daman and Diu',
    hi: 'दादरा और नगर हवेली और दमन और दीव',
    te: 'దాద్రా నగర్ హవేలీ, డామన్ డయ్యూ'
  ),
  (code: '27', en: 'Maharashtra', hi: 'महाराष्ट्र', te: 'మహారాష్ట్ర'),
  (code: '29', en: 'Karnataka', hi: 'कर्नाटक', te: 'కర్ణాటక'),
  (code: '30', en: 'Goa', hi: 'गोवा', te: 'గోవా'),
  (code: '31', en: 'Lakshadweep', hi: 'लक्षद्वीप', te: 'లక్షద్వీప్'),
  (code: '32', en: 'Kerala', hi: 'केरल', te: 'కేరళ'),
  (code: '33', en: 'Tamil Nadu', hi: 'तमिलनाडु', te: 'తమిళనాడు'),
  (code: '34', en: 'Puducherry', hi: 'पुडुचेरी', te: 'పుదుచ్చేరి'),
  (code: '35', en: 'Andaman and Nicobar Islands', hi: 'अंडमान और निकोबार द्वीपसमूह', te: 'అండమాన్ నికోబార్ దీవులు'),
  (code: '36', en: 'Telangana', hi: 'तेलंगाना', te: 'తెలంగాణ'),
  (code: '37', en: 'Andhra Pradesh', hi: 'आंध्र प्रदेश', te: 'ఆంధ్రప్రదేశ్'),
  (code: '38', en: 'Ladakh', hi: 'लद्दाख', te: 'లడఖ్'),
  (code: '97', en: 'Other Territory', hi: 'अन्य क्षेत्र', te: 'ఇతర ప్రాంతం'),
];

/// The state's name in the app language (en, hi or te).
String stateName(IndianState s, String languageCode) => switch (languageCode) {
      'hi' => s.hi,
      'te' => s.te,
      _ => s.en,
    };
