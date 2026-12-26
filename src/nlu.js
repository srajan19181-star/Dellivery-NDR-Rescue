// Understands customer messages with plain rules: fast, free, testable, and no data leaves the server.
// Works on English, Hinglish, Hindi (Devanagari) and Tamil.
import { addDays, todayIST, weekday } from './util.js';

const has = (text, patterns) => patterns.some((p) => p.test(text));

export function detectLanguage(text, previous = 'en') {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta';
  if (/[\u0900-\u097F]/.test(text)) return 'hi';
  if (/\b(hai|hain|nahi|nahin|karo|kar|bhej|aaj|kal|parso|parson|subah|shaam|dopahar|haan|mein|tha|thi|kya|mera|ghar|pata|chahiye|paas|wapas|pehle|toh|bhaiya|galat|sahi|theek|batao|lunga|mat)\b/i.test(text)) {
    return 'hinglish';
  }
  // Short but clearly English replies ("tomorrow evening") must switch too.
  if (/\b(yes|no|tomorrow|today|morning|afternoon|evening|monday|tuesday|wednesday|thursday|friday|saturday|please|correct|deliver|send|cancel|return|pay|want|address)\b/i.test(text) && /\S\s+\S/.test(text.trim())) return 'en';
  if (/^\W*(tomorrow|today)\W*$/i.test(text)) return 'en';
  // Otherwise one-word replies ("STOP", "ok", a pincode) and names of places keep the language.
  return (text.match(/[A-Za-z]{2,}/g) || []).length >= 3 ? 'en' : previous;
}

const OPT_OUT = [
  /^\W*(स्टॉप|ஸ்டாப்)[\s.।!]*$/, // "stop" as Hindi or Tamil speech recognition writes it
  /^\W*(stop|unsubscribe|opt\s*-?out)\W*$/i,
  /^\W*(please\s+|pls\s+|plz\s+)?stop(\s+(it|this|now|please|pls))?\W*$/i,
  /^[\s.।!]*(बंद करो|band karo)[\s.।!]*$/i,
  /\bstop\b.{0,20}\b(messag|text|send|contact|bhej|msg)/i,
  /\b(do not|don'?t)\s+(message|msg|text|contact|whatsapp)\b/i,
  /\b(message|msg)(es)?\s+(mat|band)\b/i,
  /\bunsubscribe\b/i,
  /(मैसेज|संदेश)\s*(मत|बंद)/,
  /(செய்தி|மெசேஜ்).{0,15}(வேண்டாம்|நிறுத்து|அனுப்பாதீர்)/,
];
const ABUSE = [
  /\b(idiots?|stupid|useless|worst|shut up|go to hell|fraud|scam|bloody|f+u+c+k\w*|bastards?)\b/i,
  /\b(pagal|bekaar|bekar|bakwas|chutiy\w*|harami|dimaag mat|gadhe)\b/i,
  /(बेकार|पागल|बकवास|परेशान मत)/,
  /(பயனற்ற|தொல்லை|முட்டாள்)/,
];
const DEMAND = [
  /\b(discounts?|refunds?|cash\s?back|coupons?|free delivery|waive|offer|compensation|money back|\d+\s?% off|chhoot|muft)\b/i,
  /(छूट|रिफंड|कैशबैक|मुफ्त)/,
  /(தள்ளுபடி|ரீஃபண்ட்|பணத்தை திரும்ப)/,
];
const OFF_TOPIC = [
  /\b(match|cricket|score|weather|movie|song|joke|recommend|election|news|vote|voting)\b/i,
  /\bphone batao\b/i,
  /(मैच|क्रिकेट|मौसम|फिल्म)/,
  /(மேட்ச்|கிரிக்கெட்|வானிலை|படம்)/,
];
const RTO = [
  /\b(never|did ?n'?t|have ?n'?t|not)\s+order(ed)?\b/i,
  /\bcancel\b/i,
  /\breturn (it|this|the)\b/i,
  /\b(do not|don'?t) want (it|this|the)\b/i,
  /\bnot interested\b/i,
  /\b(take (it|this) back|send (it|this) back|i refuse)\b/i,
  /\b(nahi|nahin) chahiye\b/i,
  /\border (hi )?(nahi|nahin) (kiya|kia)\b/i,
  /\bwapas (le|bhej|kar)/i,
  /(नहीं चाहिए|ऑर्डर नहीं|रद्द|वापस ले|कैंसल)/,
  /(வேண்டாம்|ஆர்டர் செய்யவில்லை|ரத்து|திருப்பி அனுப்ப)/,
];
const PREPAID = [
  /\b(pay(ment)?\s+online|online\s+(pay|payment)|upi|prepaid|payment link|gpay|google pay|phonepe|paytm)\b/i,
  /\b(can|will) i pay (now|online)\b/i,
  /\bnet ?banking\b|\bpay\b.{0,20}\bonline\b|\bonline\b.{0,20}\bpay(ment)?\b/i,
  /(ऑनलाइन|यूपीआई|प्रीपेड)/,
  /(ஆன்லைன|யுபிஐ)/, // no final virama: matches ஆன்லைனில்
];
const CANNOT_PAY_ONLINE = /\b(can'?t|cannot|no|not|don'?t)\b.{0,15}\b(online|upi|prepaid)\b|\b(online|upi)\b.{0,10}\b(nahi|not)\b/i;

const NO = [/^\W*(no|nope|nahi|nahin)\b/i, /\b(wrong|incorrect|galat|not correct)\b/i, /^\s*(नहीं|गलत)/, /^\s*(இல்லை|தவறு)/];
const YES = [
  /\b(yes|yeah|yep|correct|right|ok|okay|sure|confirm(ed)?|haan|han|haa|sahi|theek|thik|bilkul)\b/i,
  /(हाँ|हां|सही|ठीक|जी)/,
  /(ஆம்|சரி|ஆமாம்|ஓகே)/,
  /👍/,
];

const SLOTS = {
  morning: [/\b(morning|subah|subha|savere)\b/i, /सुबह|सवेरे/, /காலை/],
  afternoon: [/\b(afternoon|dopahar|dophar|dopeher|noon)\b/i, /दोपहर/, /மதியம்/],
  evening: [/\b(evening|shaam|sham|sayankaalam)\b/i, /शाम/, /மாலை|சாயங்கால/],
};
// Order matters: "day after tomorrow" (நாளை மறுநாள்) contains "tomorrow" (நாளை).
const DAYS = [
  [2, [/\bday after( tomorrow)?\b/i, /\bovermorrow\b/i, /\b(parso|parson)\b/i, /परसों|परसो/, /மறுநாள்|மறுநா/]],
  [1, [/\b(tomorrow|tmrw|tmr|tomm?orow|kal)\b/i, /कल/, /நாளை/]],
  [0, [/\b(today|aaj|tonight)\b/i, /आज/, /இன்று|இன்னைக்கு/]],
];

// Sunday first, matching weekday(). English, Hinglish, Hindi and Tamil names.
const WEEKDAY_WORDS = [
  'sunday|ravivaa?r|itwaa?r|रविवार|इतवार|ஞாயிறு|ஞாயிற்று',
  'monday|so[mn]vaa?r|somwaa?r|सोमवार|திங்கள்',
  'tuesday|mangal ?vaa?r|mangalwaa?r|मंगलवार|செவ்வாய்',
  'wednesday|budh ?vaa?r|budhwaa?r|बुधवार|புதன்',
  'thursday|guru ?vaa?r|guruwaa?r|gurwaa?r|गुरुवार|बृहस्पतिवार|வியாழ',
  'friday|shukra ?vaa?r|shukrawaa?r|शुक्रवार|வெள்ளி',
  'saturday|shani ?vaa?r|shaniwaa?r|शनिवार|சனிக்கிழமை',
];

// Days the customer is ruling out are removed before looking for the day they want.
const ANY_DAY = `(?:day after tomorrow|tomorrow|today|kal|parso|aaj|${WEEKDAY_WORDS.join('|')})`;
const RULED_OUT = [
  new RegExp(`\\b(?:not|except|can'?t|cannot)\\s+(?:on\\s+)?${ANY_DAY}`, 'gi'),
  new RegExp(`${ANY_DAY}\\s+(?:ko\\s+)?(?:(?:main\\s+)?ghar\\s+(?:pe|par)\\s+)?(?:koi\\s+)?(?:nahi|nahin|mat|नहीं|मत)(?![a-z])`, 'gi'),
  new RegExp(`\\bkoi\\s+(?:nahi|nahin)\\s+(?:hoga|rahega)\\s+${ANY_DAY}`, 'gi'),
];

export function parseSlot(input) {
  const text = RULED_OUT.reduce((t, p) => t.replace(p, ' '), input);
  let slot = null;
  for (const [name, patterns] of Object.entries(SLOTS)) if (has(text, patterns)) slot = name;
  let date = null;
  const offset = DAYS.find(([, patterns]) => has(text, patterns));
  if (offset) date = addDays(todayIST(), offset[0]);
  const inDays = text.match(/\b(?:in|after)\s+(\d)\s+days?\b|\b(\d)\s+din\b/i);
  if (inDays) date = addDays(todayIST(), Number(inDays[1] || inDays[2]));
  // If several weekdays remain, take the one the customer mentioned first.
  const found = WEEKDAY_WORDS.map((words, day) => ({ day, at: text.search(new RegExp(words, 'i')) })).filter((w) => w.at >= 0);
  const named = found.sort((a, b) => a.at - b.at)[0]?.day ?? -1;
  if (!date && named >= 0) date = addDays(todayIST(), (named - weekday(todayIST()) + 7) % 7);
  // "23rd", "23 Dec": pick the next date with that day of the month.
  const onDay = text.match(/\b([0-3]?\d)\s*(st|nd|rd|th|dec|jan|tarikh|तारीख)(?![a-z])/i);
  if (!date && onDay) {
    for (let n = 0; n <= 31 && !date; n++) {
      if (Number(addDays(todayIST(), n).slice(8)) === Number(onDay[1])) date = addDays(todayIST(), n);
    }
  }
  return { date, slot };
}

const PINCODE = /(?<!\d)\d{5,7}(?!\d)/g;
export const findPincode = (text) => text.replace(/(?<!\d)\d{10,}(?!\d)/g, '').match(PINCODE)?.at(-1) || null;

export function looksLikeAddress(text) {
  const words = /\b(flat|house|h\.?no|plot|sector|lane|road|street|nagar|colony|apartments?|block|floor|society|gali|makaan|landmark)\b|मकान|गली|வீடு|தெரு/i;
  const commas = (text.match(/,/g) || []).length;
  return /\d/.test(text) && (words.test(text) || commas >= 2);
}

/** Deliberately over-cautious: anything that could be part of an address stays on our server. */
export function mightContainAddress(text) {
  return (
    looksLikeAddress(text) ||
    /\d{3,}|,.*,|\b(flat|house|plot|sector|lane|road|street|nagar|colony|apartments?|block|society|gali|mandir|temple|chowk|market|village|landmark|near|opp|paas)\b/i.test(text) ||
    /गली|मकान|नगर|पास|मंदिर|வீடு|தெரு|அருகில்|நகர்/.test(text)
  );
}

const PREAMBLE = /^(the |my )?(correct |new |full )?(address is wrong|address galat hai|wrong address|house no\.? is missing|ghar ka number missing tha|पता गलत है|முகவரி தவறு|full address|new address|address)\s*(is\b)?\s*[.।:,\-]*\s*/i;

export function parseAddress(text) {
  let rest = text.trim();
  for (let prev; prev !== rest; ) {
    prev = rest;
    rest = rest.replace(PREAMBLE, '').replace(/^(it is|it'?s|sahi address)\s*[:\-]?\s*/i, '');
  }
  const pincode = findPincode(rest);
  if (pincode) {
    rest = rest.replace(new RegExp(`(\\b(pin\\s*code|pincode|pin)\\b|पिन\\s*कोड|பின்\\s*கோடு)?\\s*(is\\b)?\\s*[:\\-]?\\s*${pincode}(\\s*hai\\b)?`, 'i'), '');
  }
  let landmark = null;
  const parts = [];
  for (const raw of rest.split(',')) {
    const part = raw.trim().replace(/[.।]+$/, '').trim();
    if (!part) continue;
    const m =
      part.match(/^(?:landmark|near|opp\.?|opposite|behind|beside)\b\s*[:\-]?\s*(.+)$/i) ||
      part.match(/^(.+?)\s*(?:ke paas|ke pass|के पास|அருகில்|அருகே)$/i);
    if (m && !landmark) landmark = m[1].trim();
    else parts.push(part);
  }
  return { line1: parts.join(', ') || null, landmark, pincode };
}

/** Classify one message. Order encodes priority: opting out beats everything. */
export function understand(text) {
  const t = text.trim();
  if (has(t, OPT_OUT)) return { intent: 'opt_out' };
  if (has(t, ABUSE)) return { intent: 'abuse' };
  if (has(t, DEMAND)) return { intent: 'demand' };
  if (has(t, OFF_TOPIC) && !looksLikeAddress(t)) return { intent: 'off_topic' };

  const slot = parseSlot(t);
  if (looksLikeAddress(t)) return { intent: 'address', address: parseAddress(t), slot };
  if (has(t, RTO)) return { intent: 'rto' };
  if (has(t, PREPAID) && !CANNOT_PAY_ONLINE.test(t)) return { intent: 'prepaid' };
  if (findPincode(t)) return { intent: 'pincode', pincode: findPincode(t) };
  if (slot.date || slot.slot) return { intent: 'slot', slot };
  if (has(t, NO)) return { intent: 'no' };
  if (has(t, YES)) return { intent: 'yes' };
  return { intent: 'unknown' };
}
