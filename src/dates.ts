import { DateTime } from "luxon";
import { getClinicNow } from "./config";

const WEEKDAYS: { dow: number; words: string[] }[] = [
  { dow: 1, words: ["monday", "mon", "somvaar", "somwar", "peer", "pir"] },
  { dow: 2, words: ["tuesday", "tues", "tue", "mangal"] },
  { dow: 3, words: ["wednesday", "wed", "budhwar", "buddh", "budh"] },
  { dow: 4, words: ["thursday", "thurs", "thur", "thu", "jummera", "jummerat", "jumeraat", "jumerat", "jummarat"] },
  { dow: 5, words: ["friday", "fri", "jummah", "jumma", "juma"] },
  { dow: 6, words: ["saturday", "sat", "haftah", "hafta"] },
  { dow: 7, words: ["sunday", "sun", "itwaar", "itwar", "aitwar"] },
];

const RELATIVE = [
  "day after tomorrow",
  "day after tommorrow",
  "day after tommorow",
  "parson",
  "parsun",
  "parso",
  "tomorrow",
  "today",
  "aaj",
  "kal",
];

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8,
  september: 9, sept: 9, sep: 9, october: 10, oct: 10, november: 11, nov: 11,
  december: 12, dec: 12,
};

function escapeRe(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const weekdayWords = WEEKDAYS.flatMap((day) => day.words).sort((a, b) => b.length - a.length);
const relativeWords = [...RELATIVE].sort((a, b) => b.length - a.length);
const weekdayAlt = weekdayWords.map(escapeRe).join("|");
const phraseRe = new RegExp(
  `\\b(?:${relativeWords.map(escapeRe).join("|")}|next\\s+(?:${weekdayAlt})|agla\\s+(?:${weekdayAlt})|agle\\s+(?:${weekdayAlt})|agli\\s+(?:${weekdayAlt})|this\\s+(?:${weekdayAlt})|${weekdayAlt})\\b`,
  "gi"
);

const monthAlt = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
const dayMonthRe = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthAlt})\\s*(20\\d{2})?\\b`, "gi");
const monthDayRe = new RegExp(`\\b(${monthAlt})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(20\\d{2})?\\b`, "gi");
const isoRe = /\b(20\d{2}-\d{2}-\d{2})\b/g;

const MONTH_FIXES: [RegExp, string][] = [
  [/\bdecemebr\b/gi, "december"],
  [/\bdecembar\b/gi, "december"],
  [/\bdecemeber\b/gi, "december"],
  [/\bdecembr\b/gi, "december"],
  [/\bdecmber\b/gi, "december"],
  [/\bdeceber\b/gi, "december"],
  [/\bdeccmber\b/gi, "december"],
];

function normalizeDateWords(text: string): string {
  return MONTH_FIXES.reduce((value, [pattern, month]) => value.replace(pattern, month), text);
}

export type DateMention = {
  phrase: string;
  date: DateTime;
  index: number;
  end: number;
  high: boolean;
};

function wordToDow(word: string): number | null {
  const lowered = word.toLowerCase();
  for (const day of WEEKDAYS) {
    if (day.words.includes(lowered)) return day.dow;
  }
  return null;
}

/**
 * Bare weekday means the next one, including today.
 * "next Tuesday" on a Tuesday means a week later. "next Monday" on a Tuesday
 * is still the coming Monday, because Monday is not today.
 */
export function dateForWeekday(dow: number, now = getClinicNow(), nextWord = false): DateTime {
  const today = now.startOf("day");
  let delta = (dow - today.weekday + 7) % 7;
  if (delta === 0 && nextWord) delta = 7;
  return today.plus({ days: delta });
}

function phraseToDate(phrase: string, now: DateTime): DateTime | null {
  const p = phrase.toLowerCase().replace(/\s+/g, " ").trim();
  const today = now.startOf("day");
  if (p === "today" || p === "aaj") return today;
  if (p === "tomorrow" || p === "kal") return today.plus({ days: 1 });
  if (
    p === "day after tomorrow" ||
    p === "day after tommorrow" ||
    p === "day after tommorow" ||
    p === "parson" ||
    p === "parso" ||
    p === "parsun"
  ) {
    return today.plus({ days: 2 });
  }
  const next = p.match(/^(next|agla|agle|agli|this)\s+(\w+)$/);
  if (next) {
    const dow = wordToDow(next[2]);
    if (!dow) return null;
    const skipToday = next[1] !== "this";
    return dateForWeekday(dow, now, skipToday);
  }
  const dow = wordToDow(p);
  return dow ? dateForWeekday(dow, now, false) : null;
}

function isHigh(text: string, index: number, length: number): boolean {
  const before = text.slice(Math.max(0, index - 16), index);
  const after = text.slice(index + length, index + length + 16);
  if (/\b(to|on|for|by)\s+$/i.test(before)) return true;
  if (/^\s*(ko|pe|par|kar do|kar dein|kar den)\b/i.test(after)) return true;
  return false;
}

type RawMention = { phrase: string; date: DateTime; index: number; end: number };

function keepNonOverlapping(items: RawMention[]): RawMention[] {
  const ranked = [...items].sort((a, b) => b.end - b.index - (a.end - a.index) || a.index - b.index);
  const kept: RawMention[] = [];
  for (const item of ranked) {
    const hits = kept.some((other) => item.index < other.end && other.index < item.end);
    if (!hits) kept.push(item);
  }
  return kept.sort((a, b) => a.index - b.index);
}

export const URDU_DAYS: { phrase: string; plus?: number; dow?: number }[] = [
  { phrase: "پرسوں", plus: 2 },
  { phrase: "جمعرات", dow: 4 },
  { phrase: "ہفتہ", dow: 6 },
  { phrase: "اتوار", dow: 7 },
  { phrase: "جمعہ", dow: 5 },
  { phrase: "منگل", dow: 2 },
  { phrase: "بدھ", dow: 3 },
  { phrase: "پیر", dow: 1 },
  { phrase: "آج", plus: 0 },
  { phrase: "کل", plus: 1 },
];

function findUrduDates(text: string, now: DateTime): RawMention[] {
  const found: RawMention[] = [];
  const today = now.startOf("day");
  for (const item of URDU_DAYS) {
    let from = 0;
    while (from < text.length) {
      const index = text.indexOf(item.phrase, from);
      if (index < 0) break;
      const date = item.dow ? dateForWeekday(item.dow, now, false) : today.plus({ days: item.plus ?? 0 });
      found.push({ phrase: item.phrase, date, index, end: index + item.phrase.length });
      from = index + item.phrase.length;
    }
  }
  return found;
}

export function findDateMentions(text: string, now = getClinicNow()): DateMention[] {
  const source = normalizeDateWords(text);
  const found: RawMention[] = [];
  const phrases = new RegExp(phraseRe.source, "gi");
  let match: RegExpExecArray | null;
  while ((match = phrases.exec(source))) {
    const date = phraseToDate(match[0], now);
    if (!date) continue;
    found.push({ phrase: match[0], date, index: match.index, end: match.index + match[0].length });
  }

  const iso = new RegExp(isoRe.source, "g");
  while ((match = iso.exec(source))) {
    const date = DateTime.fromISO(match[1], { zone: now.zone }).startOf("day");
    if (date.isValid) found.push({ phrase: match[0], date, index: match.index, end: match.index + match[0].length });
  }

  const dmy = new RegExp(dayMonthRe.source, "gi");
  while ((match = dmy.exec(source))) {
    const month = MONTHS[match[2].toLowerCase()];
    const year = match[3] ? Number(match[3]) : now.year;
    const date = DateTime.fromObject({ year, month, day: Number(match[1]) }, { zone: now.zone }).startOf("day");
    if (date.isValid) found.push({ phrase: match[0], date, index: match.index, end: match.index + match[0].length });
  }

  const mdy = new RegExp(monthDayRe.source, "gi");
  while ((match = mdy.exec(source))) {
    const month = MONTHS[match[1].toLowerCase()];
    const year = match[3] ? Number(match[3]) : now.year;
    const date = DateTime.fromObject({ year, month, day: Number(match[2]) }, { zone: now.zone }).startOf("day");
    if (date.isValid) found.push({ phrase: match[0], date, index: match.index, end: match.index + match[0].length });
  }

  found.push(...findUrduDates(source, now));

  return keepNonOverlapping(found).map((item) => ({
    ...item,
    high: isHigh(source, item.index, item.end - item.index),
  }));
}

/**
 * Dates written in the patient's message win over the model's guess.
 * The model is used only when the message itself has no date.
 */
export function resolveDate(userText: string, aiDateText: string | null, now = getClinicNow()): DateTime | null {
  const mentions = findDateMentions(userText, now);
  const high = mentions.filter((item) => item.high);
  if (high.length) return high[high.length - 1].date;
  if (mentions.length) return mentions[mentions.length - 1].date;
  if (aiDateText) {
    const fromModel = findDateMentions(aiDateText, now);
    if (fromModel.length) return fromModel[fromModel.length - 1].date;
  }
  return null;
}

export type ResolvedTime = { same: true } | { same: false; hour: number; minute: number };

export function hasSameTime(text: string): boolean {
  return /\bsame time\b|\bsame waqt\b|\busi time\b|\busi waqt\b|\bwahi time\b|\bwahi waqt\b/i.test(text);
}

export function to24(hour: number, minute: number, ampm?: string): { hour: number; minute: number } | null {
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;
  let h = hour;
  const marker = ampm?.toLowerCase();
  if (marker === "am") {
    if (h > 12) return null;
    if (h === 12) h = 0;
  } else if (marker === "pm") {
    if (h > 12) return null;
    if (h < 12) h += 12;
  } else if (h >= 1 && h <= 7) {
    h += 12;
  }
  if (h > 23) return null;
  return { hour: h, minute };
}

const URDU_HOURS: [string, number][] = [
  ["گیارہ", 11],
  ["بارہ", 12],
  ["دس", 10],
  ["آٹھ", 8],
  ["سات", 7],
  ["پانچ", 5],
  ["چار", 4],
  ["تین", 3],
  ["نو", 9],
  ["چھ", 6],
  ["دو", 2],
  ["ایک", 1],
];

export function parseExplicitTime(text: string): { hour: number; minute: number } | null {
  if (text.includes("بجے")) {
    const word = URDU_HOURS.find(([hourWord]) => text.includes(hourWord));
    if (word) return to24(word[1], 0);
  }
  const at = text.match(/\bat\s+(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)?\b/i);
  if (at) return to24(Number(at[1]), Number(at[2] ?? 0), at[3]);
  const hm = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(am|pm)?\b/);
  if (hm) return to24(Number(hm[1]), Number(hm[2]), hm[3]);
  const ampm = text.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/i);
  if (ampm) return to24(Number(ampm[1]), Number(ampm[2] ?? 0), ampm[3]);
  const bare = text.trim().match(/^(\d{1,2})(?:[:.](\d{2}))?$/);
  if (bare) return to24(Number(bare[1]), Number(bare[2] ?? 0));
  return null;
}

function hasClock(text: string): boolean {
  return (
    /\bat\s+\d{1,2}\b/i.test(text) ||
    /\b\d{1,2}:\d{2}\b/.test(text) ||
    /\b\d{1,2}(?:[:.]\d{2})?\s*(am|pm)\b/i.test(text) ||
    (text.includes("بجے") && URDU_HOURS.some(([word]) => text.includes(word)))
  );
}

export function resolveTime(userText: string, aiTimeText: string | null, aiSameTime: boolean): ResolvedTime | null {
  if (hasClock(userText)) {
    const explicit = parseExplicitTime(userText);
    if (explicit) return { same: false, ...explicit };
  }
  if (hasSameTime(userText)) return { same: true };
  if (aiTimeText) {
    const parsed = parseExplicitTime(aiTimeText.trim());
    if (parsed) return { same: false, ...parsed };
  }
  if (aiSameTime) return { same: true };
  if (userText.trim().length <= 48) {
    const short = parseExplicitTime(userText);
    if (short) return { same: false, ...short };
  }
  return null;
}
