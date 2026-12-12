// =====================================================================================================
//  ALL TEXT THAT SEEDED LEADS SHOW LIVES IN THIS ONE FILE.
//
//  >>> REVIEW THE HINDI (hi) AND PUNJABI (pa) HERE. <<<
//  Everything is fictional demo data: names, projects, phone numbers and enquiries. No real
//  builder, brand, clinic or institute is named. Phone numbers are generated elsewhere, from the
//  non-dialable block +91 00000 xxxxx.
//
//  How a message is built: scripts/seedLeads.js picks the facts first (for example "2 BHK flat in
//  Sector 70, budget 60 lakh, within 3 months"), then fills a template below with those facts.
//  The AI fields stored on the lead (marked model 'seed') are written from the SAME facts, so the
//  message and the analysis always agree. A template may leave a fact out; the stored analysis
//  then leaves it out too.
//
//  Placeholders:  {bhk} {ptype} {area} {budget} {range} {timeline} {project}
//                 {treatment} {weekday}   {course} {class}
//  Script rules:  Latin digits everywhere. "BHK" stays Latin. Place names that appear in the
//                 business profile (Sector 70, Kharar, ...) get a Devanagari/Gurmukhi spelling in
//                 AREA_LABELS.
// =====================================================================================================

export const LANGS = ['en', 'hinglish', 'hi', 'pa'];

// ---- people ---------------------------------------------------------------------------------------
// Latin names are used for English and Hinglish leads, and for about 40% of Hindi/Punjabi leads
// (people often type their name in English). Devanagari / Gurmukhi names for the rest.
export const NAMES = {
  latin: {
    first: [
      'Aarav',
      'Aditi',
      'Akash',
      'Amandeep',
      'Ananya',
      'Arjun',
      'Bhavna',
      'Chetan',
      'Deepak',
      'Divya',
      'Gurpreet',
      'Harleen',
      'Harpreet',
      'Ishita',
      'Jaspreet',
      'Kabir',
      'Karan',
      'Kavita',
      'Kiran',
      'Lakshay',
      'Manpreet',
      'Meera',
      'Mohit',
      'Naveen',
      'Neha',
      'Nikhil',
      'Pooja',
      'Pradeep',
      'Priya',
      'Rahul',
      'Rajveer',
      'Ritika',
      'Rohit',
      'Sandeep',
      'Sanjana',
      'Simran',
      'Sukhdeep',
      'Tanvi',
      'Vikram',
      'Yash',
    ],
    last: [
      'Sharma',
      'Verma',
      'Gill',
      'Sandhu',
      'Singh',
      'Kaur',
      'Mehta',
      'Bansal',
      'Chauhan',
      'Arora',
      'Malhotra',
      'Bajwa',
      'Dhillon',
      'Garg',
      'Kapoor',
      'Thakur',
      'Walia',
      'Grewal',
      'Saini',
      'Joshi',
      'Bhatia',
      'Sethi',
      'Rana',
      'Tiwari',
      'Khanna',
    ],
  },
  devanagari: {
    first: [
      'आरव',
      'अदिति',
      'आकाश',
      'अनन्या',
      'अर्जुन',
      'भावना',
      'चेतन',
      'दीपक',
      'दिव्या',
      'इशिता',
      'कबीर',
      'करण',
      'कविता',
      'किरण',
      'मीरा',
      'मोहित',
      'नवीन',
      'नेहा',
      'निखिल',
      'पूजा',
      'प्रदीप',
      'प्रिया',
      'राहुल',
      'रितिका',
      'रोहित',
      'संदीप',
      'सविता',
      'विक्रम',
      'यश',
      'सुमन',
    ],
    last: [
      'शर्मा',
      'वर्मा',
      'मेहता',
      'बंसल',
      'चौहान',
      'अरोड़ा',
      'कपूर',
      'ठाकुर',
      'गर्ग',
      'सैनी',
      'जोशी',
      'भाटिया',
    ],
  },
  gurmukhi: {
    first: [
      'ਅਮਨਦੀਪ',
      'ਗੁਰਪ੍ਰੀਤ',
      'ਹਰਲੀਨ',
      'ਹਰਪ੍ਰੀਤ',
      'ਜਸਪ੍ਰੀਤ',
      'ਕਿਰਨ',
      'ਮਨਪ੍ਰੀਤ',
      'ਸਿਮਰਨ',
      'ਸੁਖਦੀਪ',
      'ਰਾਜਵੀਰ',
      'ਬਲਵਿੰਦਰ',
      'ਜਸਵੀਰ',
      'ਹਰਜੀਤ',
      'ਗਗਨਦੀਪ',
      'ਰਮਨਦੀਪ',
      'ਪਰਮਜੀਤ',
      'ਅਰਮਾਨ',
      'ਨਵਦੀਪ',
      'ਮਨਜੀਤ',
      'ਕੁਲਦੀਪ',
    ],
    last: ['ਸਿੰਘ', 'ਕੌਰ', 'ਗਿੱਲ', 'ਸੰਧੂ', 'ਢਿੱਲੋਂ', 'ਬਾਜਵਾ', 'ਗਰੇਵਾਲ', 'ਸੈਣੀ', 'ਵਾਲੀਆ', 'ਮਾਨ', 'ਬਰਾੜ', 'ਸਿੱਧੂ'],
  },
};

// ---- places (spellings of the service areas in the business profiles) -------------------------------
// "Sector NN" is rendered by prefix; the rest are listed.
export const SECTOR_WORD = { en: 'Sector', hinglish: 'Sector', hi: 'सेक्टर', pa: 'ਸੈਕਟਰ' };
export const PLACE_NAMES = {
  Kharar: { en: 'Kharar', hinglish: 'Kharar', hi: 'खरड़', pa: 'ਖਰੜ' },
  Zirakpur: { en: 'Zirakpur', hinglish: 'Zirakpur', hi: 'ज़ीरकपुर', pa: 'ਜ਼ੀਰਕਪੁਰ' },
};

// ---- words ------------------------------------------------------------------------------------------
export const UNIT_WORDS = {
  en: { lakh: 'lakh', crore: 'crore' },
  hinglish: { lakh: 'lakh', crore: 'crore' },
  hi: { lakh: 'लाख', crore: 'करोड़' },
  pa: { lakh: 'ਲੱਖ', crore: 'ਕਰੋੜ' },
};

export const TIMELINE_WORDS = {
  immediate: {
    en: 'immediately',
    hinglish: 'jaldi se jaldi',
    hi: 'जल्द से जल्द',
    pa: 'ਜਲਦੀ ਤੋਂ ਜਲਦੀ',
  },
  within_3_months: {
    en: 'within 2-3 months',
    hinglish: '2-3 mahine mein',
    hi: '2-3 महीने में',
    pa: '2-3 ਮਹੀਨਿਆਂ ਵਿੱਚ',
  },
  later: {
    en: 'sometime next year',
    hinglish: 'agle saal',
    hi: 'अगले साल',
    pa: 'ਅਗਲੇ ਸਾਲ',
  },
};

export const PROPERTY_WORDS = {
  flat: { en: 'flat', hinglish: 'flat', hi: 'फ्लैट', pa: 'ਫਲੈਟ' },
  house: { en: 'house', hinglish: 'ghar', hi: 'मकान', pa: 'ਮਕਾਨ' },
  plot: { en: 'plot', hinglish: 'plot', hi: 'प्लॉट', pa: 'ਪਲਾਟ' },
  commercial: { en: 'shop', hinglish: 'dukaan', hi: 'दुकान', pa: 'ਦੁਕਾਨ' },
};

export const TREATMENT_WORDS = {
  'check-up': {
    en: 'a dental check-up',
    hinglish: 'dental check-up',
    hi: 'दांतों की जांच',
    pa: 'ਦੰਦਾਂ ਦੀ ਜਾਂਚ',
  },
  cleaning: {
    en: 'teeth cleaning',
    hinglish: 'teeth cleaning',
    hi: 'दांतों की सफाई',
    pa: 'ਦੰਦਾਂ ਦੀ ਸਫ਼ਾਈ',
  },
  'root canal': { en: 'a root canal', hinglish: 'root canal', hi: 'रूट कैनाल', pa: 'ਰੂਟ ਕੈਨਾਲ' },
  braces: { en: 'braces', hinglish: 'braces', hi: 'ब्रेसेस', pa: 'ਬ੍ਰੇਸਿਜ਼' },
  whitening: {
    en: 'teeth whitening',
    hinglish: 'teeth whitening',
    hi: 'दांतों की सफेदी',
    pa: 'ਦੰਦ ਚਿੱਟੇ ਕਰਵਾਉਣ',
  },
  filling: { en: 'a filling', hinglish: 'filling', hi: 'फिलिंग', pa: 'ਫਿਲਿੰਗ' },
};

// Index 0 = Sunday (same as Date#getUTCDay).
export const WEEKDAY_WORDS = {
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hinglish: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
  hi: ['रविवार', 'सोमवार', 'मंगलवार', 'बुधवार', 'गुरुवार', 'शुक्रवार', 'शनिवार'],
  pa: ['ਐਤਵਾਰ', 'ਸੋਮਵਾਰ', 'ਮੰਗਲਵਾਰ', 'ਬੁੱਧਵਾਰ', 'ਵੀਰਵਾਰ', 'ਸ਼ੁੱਕਰਵਾਰ', 'ਸ਼ਨੀਵਾਰ'],
};

export const COURSE_WORDS = {
  maths: { en: 'maths', hinglish: 'maths', hi: 'गणित', pa: 'ਗਣਿਤ' },
  physics: { en: 'physics', hinglish: 'physics', hi: 'भौतिकी', pa: 'ਭੌਤਿਕ ਵਿਗਿਆਨ' },
  chemistry: { en: 'chemistry', hinglish: 'chemistry', hi: 'रसायन विज्ञान', pa: 'ਰਸਾਇਣ ਵਿਗਿਆਨ' },
  'jee foundation': {
    en: 'the JEE foundation batch',
    hinglish: 'JEE foundation batch',
    hi: 'JEE फाउंडेशन बैच',
    pa: 'JEE ਫਾਊਂਡੇਸ਼ਨ ਬੈਚ',
  },
};

// Invented project names. None is a real development or builder (check before adding more).
export const FICTIONAL_PROJECTS = [
  'Ardent Meadows',
  'Silverleaf Terraces',
  'Juniper Walk',
  'Tamarind Park',
  'Cobalt Square',
];

// ---- messages ---------------------------------------------------------------------------------------
// { text, intent, uses: [facts the text states], callback: true when the person asks for a call/visit }
// For real estate: a template using {bhk} is only used for a flat or a house.
export const MESSAGES = {
  real_estate: {
    en: [
      {
        intent: 'buy',
        callback: false,
        uses: ['bhk', 'ptype', 'area', 'budget'],
        text: 'Hello, I am looking to buy a {bhk} BHK {ptype} in {area}. My budget is around {budget}. Please share the available options.',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['ptype', 'area', 'range', 'timeline'],
        text: 'Interested in a {ptype} in {area}. Budget {range}. Planning to buy {timeline}. Can someone call me?',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['project', 'bhk'],
        text: 'Is {project} still available? I want to see a {bhk} BHK flat. Can I visit this weekend?',
      },
      {
        intent: 'buy',
        callback: false,
        uses: ['ptype', 'area', 'budget', 'timeline'],
        text: 'Looking for a {ptype} in {area}, budget {budget}, to buy {timeline}.',
      },
      {
        intent: 'rent',
        callback: false,
        uses: ['bhk', 'area', 'budget', 'timeline'],
        text: 'I need a {bhk} BHK flat on rent in {area}. Budget {budget} per month. Want to shift {timeline}.',
      },
      {
        intent: 'rent',
        callback: true,
        uses: ['bhk', 'area', 'budget'],
        text: 'Looking for a {bhk} BHK for rent near {area}, around {budget} per month. Please call me.',
      },
    ],
    hinglish: [
      {
        intent: 'buy',
        callback: false,
        uses: ['bhk', 'ptype', 'area', 'budget'],
        text: 'Hello, mujhe {area} mein {bhk} BHK {ptype} lena hai. Budget {budget} ke aas-paas hai. Options bhej dijiye.',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['ptype', 'area', 'range', 'timeline'],
        text: '{area} mein {ptype} chahiye. Budget {range} hai aur lena hai {timeline}. Koi call kar sakta hai?',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['project', 'bhk'],
        text: '{project} mein abhi {bhk} BHK available hai kya? Is weekend visit kar sakta hoon?',
      },
      {
        intent: 'buy',
        callback: false,
        uses: ['ptype', 'area', 'budget', 'timeline'],
        text: '{area} mein {ptype} dekh raha hoon, budget {budget}, lena hai {timeline}.',
      },
      {
        intent: 'rent',
        callback: false,
        uses: ['bhk', 'area', 'budget', 'timeline'],
        text: '{area} mein {bhk} BHK flat rent pe chahiye. Budget {budget} per month hai. Shift karna hai {timeline}.',
      },
      {
        intent: 'rent',
        callback: true,
        uses: ['bhk', 'area', 'budget'],
        text: '{area} ke paas {bhk} BHK rent pe dekh raha hoon, {budget} per month ke around. Please call karo.',
      },
    ],
    hi: [
      {
        intent: 'buy',
        callback: false,
        uses: ['bhk', 'ptype', 'area', 'budget'],
        text: 'नमस्ते, मुझे {area} में {bhk} BHK {ptype} खरीदना है। मेरा बजट लगभग {budget} है। कृपया उपलब्ध विकल्प भेजें।',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['ptype', 'area', 'range', 'timeline'],
        text: '{area} में {ptype} चाहिए। बजट {range} है और खरीदना है {timeline}। क्या कोई मुझे फोन कर सकता है?',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['project', 'bhk'],
        text: 'क्या {project} में अभी {bhk} BHK उपलब्ध है? क्या मैं इस सप्ताहांत देखने आ सकता हूँ?',
      },
      {
        intent: 'buy',
        callback: false,
        uses: ['ptype', 'area', 'budget', 'timeline'],
        text: '{area} में {ptype} देख रहा हूँ, बजट {budget}, खरीदना है {timeline}।',
      },
      {
        intent: 'rent',
        callback: false,
        uses: ['bhk', 'area', 'budget', 'timeline'],
        text: '{area} में किराए पर {bhk} BHK फ्लैट चाहिए। बजट {budget} प्रति माह है। शिफ्ट करना है {timeline}।',
      },
      {
        intent: 'rent',
        callback: true,
        uses: ['bhk', 'area', 'budget'],
        text: '{area} के पास किराए पर {bhk} BHK चाहिए, लगभग {budget} प्रति माह। कृपया फोन करें।',
      },
    ],
    pa: [
      {
        intent: 'buy',
        callback: false,
        uses: ['bhk', 'ptype', 'area', 'budget'],
        text: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਨੂੰ {area} ਵਿੱਚ {bhk} BHK {ptype} ਖਰੀਦਣਾ ਹੈ। ਮੇਰਾ ਬਜਟ ਲਗਭਗ {budget} ਹੈ। ਕਿਰਪਾ ਕਰਕੇ ਵਿਕਲਪ ਭੇਜੋ।',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['ptype', 'area', 'range', 'timeline'],
        text: '{area} ਵਿੱਚ {ptype} ਚਾਹੀਦਾ ਹੈ। ਬਜਟ {range} ਹੈ ਤੇ ਖਰੀਦਣਾ ਹੈ {timeline}। ਕੀ ਕੋਈ ਮੈਨੂੰ ਫ਼ੋਨ ਕਰ ਸਕਦਾ ਹੈ?',
      },
      {
        intent: 'buy',
        callback: true,
        uses: ['project', 'bhk'],
        text: 'ਕੀ {project} ਵਿੱਚ ਹੁਣੇ {bhk} BHK ਮਿਲ ਸਕਦਾ ਹੈ? ਕੀ ਮੈਂ ਇਸ ਹਫ਼ਤੇ ਦੇ ਅੰਤ ਵਿੱਚ ਦੇਖਣ ਆ ਸਕਦਾ ਹਾਂ?',
      },
      {
        intent: 'buy',
        callback: false,
        uses: ['ptype', 'area', 'budget', 'timeline'],
        text: '{area} ਵਿੱਚ {ptype} ਦੇਖ ਰਿਹਾ ਹਾਂ, ਬਜਟ {budget}, ਖਰੀਦਣਾ ਹੈ {timeline}।',
      },
      {
        intent: 'rent',
        callback: false,
        uses: ['bhk', 'area', 'budget', 'timeline'],
        text: '{area} ਵਿੱਚ ਕਿਰਾਏ ਤੇ {bhk} BHK ਫਲੈਟ ਚਾਹੀਦਾ ਹੈ। ਬਜਟ {budget} ਪ੍ਰਤੀ ਮਹੀਨਾ ਹੈ। ਸ਼ਿਫਟ ਕਰਨਾ ਹੈ {timeline}।',
      },
      {
        intent: 'rent',
        callback: true,
        uses: ['bhk', 'area', 'budget'],
        text: '{area} ਕੋਲ ਕਿਰਾਏ ਤੇ {bhk} BHK ਚਾਹੀਦਾ ਹੈ, ਲਗਭਗ {budget} ਪ੍ਰਤੀ ਮਹੀਨਾ। ਕਿਰਪਾ ਕਰਕੇ ਫ਼ੋਨ ਕਰੋ।',
      },
    ],
  },
  clinic: {
    en: [
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'Hi, I want to book an appointment for {treatment}. Do you have a slot on {weekday}?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: 'My tooth has been paining for two days. I need {treatment}, please call me.',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'I would like {treatment}. Is the doctor available this {weekday}?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: 'How much does {treatment} cost? Please call me with the details.',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment'],
        text: 'Looking for {treatment} for my family. Please share the timings.',
      },
    ],
    hinglish: [
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'Hi, mujhe {treatment} ke liye appointment book karna hai. {weekday} ko slot milega kya?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: 'Do din se daant mein dard hai. {treatment} karwana hai, please call kijiye.',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: '{treatment} karwana hai. Kya doctor is {weekday} ko available hain?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: '{treatment} ka kitna kharcha aayega? Details ke saath call kar dijiye.',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment'],
        text: 'Family ke liye {treatment} chahiye. Timings bata dijiye.',
      },
    ],
    hi: [
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'नमस्ते, मुझे {treatment} के लिए अपॉइंटमेंट बुक करना है। क्या {weekday} को समय मिलेगा?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: 'दो दिन से दांत में दर्द है। मुझे {treatment} करवाना है, कृपया फोन करें।',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'मुझे {treatment} करवाना है। क्या डॉक्टर इस {weekday} को उपलब्ध हैं?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: '{treatment} का कितना खर्च आएगा? कृपया जानकारी के साथ फोन करें।',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment'],
        text: 'परिवार के लिए {treatment} चाहिए। कृपया समय बताएं।',
      },
    ],
    pa: [
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'ਸਤ ਸ੍ਰੀ ਅਕਾਲ, ਮੈਨੂੰ {treatment} ਲਈ ਅਪੌਇੰਟਮੈਂਟ ਬੁੱਕ ਕਰਨੀ ਹੈ। ਕੀ {weekday} ਨੂੰ ਸਮਾਂ ਮਿਲ ਸਕਦਾ ਹੈ?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: 'ਦੋ ਦਿਨਾਂ ਤੋਂ ਦੰਦ ਵਿੱਚ ਦਰਦ ਹੈ। ਮੈਨੂੰ {treatment} ਕਰਵਾਉਣਾ ਹੈ, ਕਿਰਪਾ ਕਰਕੇ ਫ਼ੋਨ ਕਰੋ।',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment', 'weekday'],
        text: 'ਮੈਨੂੰ {treatment} ਕਰਵਾਉਣਾ ਹੈ। ਕੀ ਡਾਕਟਰ ਇਸ {weekday} ਨੂੰ ਉਪਲਬਧ ਹਨ?',
      },
      {
        intent: 'book',
        callback: true,
        uses: ['treatment'],
        text: '{treatment} ਦਾ ਕਿੰਨਾ ਖਰਚਾ ਆਵੇਗਾ? ਕਿਰਪਾ ਕਰਕੇ ਜਾਣਕਾਰੀ ਨਾਲ ਫ਼ੋਨ ਕਰੋ।',
      },
      {
        intent: 'book',
        callback: false,
        uses: ['treatment'],
        text: 'ਪਰਿਵਾਰ ਲਈ {treatment} ਚਾਹੀਦਾ ਹੈ। ਕਿਰਪਾ ਕਰਕੇ ਸਮਾਂ ਦੱਸੋ।',
      },
    ],
  },
  coaching: {
    en: [
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'My son is in class {class}. Please share the fees and timings for {course} classes.',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['class', 'course'],
        text: 'Do you have a demo class for {course}? It is for a class {class} student. Please call me.',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'My daughter studies in class {class} and needs help with {course}. What is the batch schedule?',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['course'],
        text: 'I want details of {course}. Can someone call me back?',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'Admission enquiry for class {class}, {course}. Please send the details.',
      },
    ],
    hinglish: [
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'Mera beta class {class} mein hai. {course} classes ki fees aur timings bata dijiye.',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['class', 'course'],
        text: '{course} ki demo class milegi kya? Class {class} ke student ke liye hai. Please call kijiye.',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'Meri beti class {class} mein hai aur {course} mein help chahiye. Batch ka schedule kya hai?',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['course'],
        text: '{course} ki details chahiye. Koi call back kar sakta hai?',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'Class {class} ke liye admission enquiry hai, {course}. Details bhej dijiye.',
      },
    ],
    hi: [
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'मेरा बेटा कक्षा {class} में है। कृपया {course} की कक्षाओं की फीस और समय बताएं।',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['class', 'course'],
        text: 'क्या {course} की डेमो क्लास मिलेगी? यह कक्षा {class} के विद्यार्थी के लिए है। कृपया फोन करें।',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'मेरी बेटी कक्षा {class} में पढ़ती है और उसे {course} में मदद चाहिए। बैच का समय क्या है?',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['course'],
        text: 'मुझे {course} की जानकारी चाहिए। क्या कोई वापस फोन कर सकता है?',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'कक्षा {class} के लिए प्रवेश की जानकारी चाहिए, {course}। कृपया विवरण भेजें।',
      },
    ],
    pa: [
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'ਮੇਰਾ ਪੁੱਤਰ ਜਮਾਤ {class} ਵਿੱਚ ਹੈ। ਕਿਰਪਾ ਕਰਕੇ {course} ਦੀਆਂ ਕਲਾਸਾਂ ਦੀ ਫੀਸ ਤੇ ਸਮਾਂ ਦੱਸੋ।',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['class', 'course'],
        text: 'ਕੀ {course} ਦੀ ਡੈਮੋ ਕਲਾਸ ਮਿਲ ਸਕਦੀ ਹੈ? ਇਹ ਜਮਾਤ {class} ਦੇ ਵਿਦਿਆਰਥੀ ਲਈ ਹੈ। ਕਿਰਪਾ ਕਰਕੇ ਫ਼ੋਨ ਕਰੋ।',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'ਮੇਰੀ ਧੀ ਜਮਾਤ {class} ਵਿੱਚ ਪੜ੍ਹਦੀ ਹੈ ਤੇ ਉਸਨੂੰ {course} ਵਿੱਚ ਮਦਦ ਚਾਹੀਦੀ ਹੈ। ਬੈਚ ਦਾ ਸਮਾਂ ਕੀ ਹੈ?',
      },
      {
        intent: 'enquire',
        callback: true,
        uses: ['course'],
        text: 'ਮੈਨੂੰ {course} ਦੀ ਜਾਣਕਾਰੀ ਚਾਹੀਦੀ ਹੈ। ਕੀ ਕੋਈ ਵਾਪਸ ਫ਼ੋਨ ਕਰ ਸਕਦਾ ਹੈ?',
      },
      {
        intent: 'enquire',
        callback: false,
        uses: ['class', 'course'],
        text: 'ਜਮਾਤ {class} ਲਈ ਦਾਖ਼ਲੇ ਦੀ ਜਾਣਕਾਰੀ ਚਾਹੀਦੀ ਹੈ, {course}। ਕਿਰਪਾ ਕਰਕੇ ਵੇਰਵੇ ਭੇਜੋ।',
      },
    ],
  },
};

// A second enquiry from someone who already wrote (the possible-duplicate leads).
export const FOLLOW_UP_MESSAGES = {
  en: [
    'Any update on my earlier enquiry?',
    'I wrote a few days ago. Please call me back.',
    'Following up on my enquiry, is anyone there?',
  ],
  hinglish: [
    'Meri pehle wali enquiry ka kuch update hai kya?',
    'Kuch din pehle likha tha. Please call back kijiye.',
    'Enquiry ke baare mein follow-up kar raha hoon, koi hai?',
  ],
  hi: [
    'मेरी पिछली पूछताछ का कोई अपडेट है क्या?',
    'कुछ दिन पहले लिखा था। कृपया वापस फोन करें।',
    'अपनी पूछताछ के बारे में दोबारा लिख रहा हूँ, कोई है?',
  ],
  pa: [
    'ਮੇਰੀ ਪਹਿਲੀ ਪੁੱਛਗਿੱਛ ਬਾਰੇ ਕੋਈ ਜਾਣਕਾਰੀ ਹੈ?',
    'ਕੁਝ ਦਿਨ ਪਹਿਲਾਂ ਲਿਖਿਆ ਸੀ। ਕਿਰਪਾ ਕਰਕੇ ਵਾਪਸ ਫ਼ੋਨ ਕਰੋ।',
    'ਆਪਣੀ ਪੁੱਛਗਿੱਛ ਬਾਰੇ ਦੁਬਾਰਾ ਲਿਖ ਰਿਹਾ ਹਾਂ, ਕੋਈ ਹੈ?',
  ],
};

// Rule spam: [message, reason the rules give]. Reasons are from services/spamRules.js.
export const SPAM_MESSAGES = [
  [
    'Earn 50000 per day from home!! visit www.quick-cash.example now http://cash.example http://money.example',
    'too_many_urls',
  ],
  [
    'Cheap followers and likes http://boost.example http://likes.example http://fans.example',
    'too_many_urls',
  ],
  ['www.crypto-win.example', 'only_urls'],
  ['aaaaaaaaaaaaaaaa', 'repeated_characters'],
  ['asdasdasdasdasdasd', 'repeated_characters'],
  ['Great offer for you, contact our SEO team for rank 1 on Google', 'too_fast'],
  ['Hello dear sir we can build your app very cheap please reply', 'honeypot'],
  ['!!!!!!!!!!!!!!!!!!', 'repeated_characters'],
];

// ---- notes and call logs written by the team (English and Hinglish, as a real team would) -------------
export const NOTE_TEXTS = [
  'Asked to call back after 6 pm.',
  'Wants two or three options on WhatsApp before deciding.',
  'Shared the brochure. Will discuss with family.',
  'Comparing with another place nearby. Follow up in a few days.',
  'Phone was busy, will try again tomorrow.',
  'Prefers a weekend visit.',
  'Family wants to see it together. Visit planned.',
  'Bhai ne bola budget thoda badh sakta hai.',
  'Customer ne kal dobara call karne ko kaha.',
  'Documents list bhej di hai.',
];
export const CALL_TEXTS = [
  'Spoke for about 5 minutes. Interested, wants a visit this weekend.',
  'Called, no answer. Will retry in the evening.',
  'Spoke for 3 minutes. Needs to check with family and will call back.',
  'Explained the options and prices. Asked us to send details on WhatsApp.',
  'Short call. Not ready yet, asked to check again next month.',
  'Spoke for 10 minutes. Very interested, wants to book a slot.',
  'Call connected, they were driving. Will call again later.',
  'Customer se baat hui, interested hain, kal visit karenge.',
  'Phone nahi utha, WhatsApp pe message chhod diya.',
  'Pricing samjhayi. Wo soch ke batayenge.',
];

// ---- plain-text analysis templates (the AI fields marked model 'seed') ---------------------------------
// These are NOT written by a model. They are filled from the facts that built the message.
export const SUMMARY_TEMPLATES = {
  real_estate: {
    buy: 'Wants to buy {what}{where}{budget}{timeline}.',
    rent: 'Wants to rent {what}{where}{budget}{timeline}.',
  },
  clinic: 'Wants an appointment for {treatment}{weekday}.',
  coaching: 'Enquiry about {course} for a class {class} student.',
  followUp: 'Follow-up from someone who enquired earlier.',
};

export const REASON_TEXTS = {
  immediate: 'Wants to move immediately',
  within_3_months: 'Plans to act within 3 months',
  later: 'Plans to act later',
  budget: 'States a budget',
  location: 'Names a specific area',
  callback: 'Asks for a call or a visit',
  base: 'Genuine enquiry with contact details',
};

export const FOLLOW_UP_SUMMARY_NOTE = 'Same phone number as an earlier lead';

// ---- English fragments used to build the plain-text summaries ---------------------------------------
export const SUMMARY_PARTS = {
  property: { flat: 'flat', house: 'house', plot: 'plot', commercial: 'shop' },
  where: ' in {area}',
  budgetBuy: ' with a budget of {budget}',
  budgetRent: ' with a budget of {budget} per month',
  timeline: {
    immediate: ', wants to move immediately',
    within_3_months: ', planning within 3 months',
    later: ', planning later',
  },
  weekday: ' on {weekday}',
};

// Campaign names shown in attribution (fictional).
export const CAMPAIGNS = {
  real_estate: ['mohali-2bhk-launch', 'sector70-site-visit', 'plots-kharar-diwali'],
  clinic: ['dental-checkup-offer', 'braces-consult-free', 'whitening-summer'],
  coaching: ['jee-foundation-batch', 'demo-class-saturday', 'class10-maths-boost'],
};
