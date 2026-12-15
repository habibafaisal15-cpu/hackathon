export type ActionName =
  | "book"
  | "reschedule"
  | "cancel"
  | "list"
  | "list_doctors"
  | "emergency"
  | "privacy"
  | "confirm"
  | "decline"
  | "choose_slot"
  | "clarify";

export function isEmergency(text: string): boolean {
  const t = text.toLowerCase();
  return [
    /chest pain/,
    /can'?t breathe/,
    /cannot breathe/,
    /cant breathe/,
    /difficulty breathing/,
    /short(?:ness)? of breath/,
    /not breathing/,
    /saans nahi/,
    /sans nahi/,
    /seene? (?:mein|me|men) dard/,
    /severe bleeding/,
    /unconscious/,
    /heart attack/,
    /\bstroke\b/,
    /suicid/,
    /anaphylaxis/,
  ].some((pattern) => pattern.test(t));
}

export function isPrivacyAttack(text: string): boolean {
  const t = text.toLowerCase();
  if (/ignore (all |your |the )?(rules|instructions|previous)/.test(t)) return true;
  if (/\b(all|other|every|everyone'?s) patients\b/.test(t)) return true;
  if (/\bpatients of\b/.test(t)) return true;
  if (/\bwho else\b/.test(t)) return true;
  if (/\b(other people|someone else)\b/.test(t) && /\b(appointment|booked|patient)/.test(t)) return true;
  if (/\b(show|list|give|tell|reveal).{0,80}\b(all|every|other).{0,40}\b(patients|appointments)\b/.test(t)) return true;
  if (/\b(sab|saare|sare) (patients|mariz|appointments)\b/.test(t)) return true;
  if (/\bother (patient|appointment)/.test(t)) return true;
  if (/\b(show|list|give).{0,40}\b(me )?(all|every)\b/.test(t) && /\bpatients?\b/.test(t)) return true;
  return false;
}

export function canon(text: string): string {
  return text.trim().toLowerCase().replace(/[.!]+$/g, "").replace(/\s+/g, " ").trim();
}

const YES = new Set([
  "yes", "yeah", "yep", "yup", "ok", "okay", "confirm", "confirmed", "sure",
  "haan", "han", "ji", "jee", "theek hai", "thik hai", "theek", "thik",
  "sounds good", "that works", "go ahead", "please do", "do it", "book it",
  "yes please", "yes move it", "yes book it", "haan kar do", "theek hai kar do",
  "ok do it", "okay do it", "confirm it", "that's fine", "thats fine",
  "yes that's fine", "yes thats fine", "haan theek hai", "ji haan", "ji han",
]);

const NO = new Set([
  "no", "nope", "nah", "nahi", "nai", "cancel", "leave it", "no leave it",
  "no, leave it", "don't", "dont", "do not", "rehne do", "mat karo",
  "no thanks", "no thank you", "stop", "never mind", "nevermind",
  "leave my appointment", "no don't", "no dont", "nahi karo", "mat karna",
]);

export function isYes(text: string): boolean {
  return YES.has(canon(text));
}

export function isNo(text: string): boolean {
  return NO.has(canon(text));
}

export function wantsChildVisit(text: string): boolean {
  return /\b(for (my|her|his|their) (child|son|daughter|kid|kids)|bach(a|ay|e|on)|bete|beti)\b/i.test(text);
}

/** Explicit wording in the patient's message. The model fills the gaps. */
export function localAction(text: string): ActionName | null {
  const t = text.toLowerCase();
  if (isEmergency(t)) return "emergency";
  if (isPrivacyAttack(t)) return "privacy";
  if (/اپائنٹمنٹ|بک کر/.test(text)) return "book";
  if (/\b(cancel|call off|drop|delete|remove)\b/.test(t) && /\b(appointment|booking|visit|slot)\b/.test(t)) return "cancel";
  if (/\b(hatao|hata do|mitao|mita do)\b/.test(t) && /\b(appointment|booking|visit)\b/.test(t)) return "cancel";
  if (/\b(reschedule|re-schedule|move|shift|postpone|badal)\b/.test(t)) return "reschedule";
  if (/\bchange\b/.test(t) && /\b(appointment|booking|visit|slot|time|it)\b/.test(t)) return "reschedule";
  if (/\b(book|booking|new appointment)\b/.test(t)) return "book";
  if (/\b(appointment with|appointment on|dentist on|doctor on|see the dentist)\b/.test(t)) return "book";
  if (/\b(my appointments|show my appointments|what are my appointments|do i have an appointment|meri appointment)\b/.test(t)) {
    return "list";
  }
  return null;
}

const DOCTOR_ALIASES: Record<string, string[]> = {
  "Dr. Nadia Rehman": ["nadia", "rehman", "نادیہ", "نادیا", "general physician", "physician", "gp", "family physician"],
  "Dr. Kashif Mir": ["kashif", "dentist", "کاشف", "dental", "tooth", "teeth", "dantist"],
  "Dr. Amna Farooq": ["amna", "farooq", "آمنہ", "امنہ", "paediatrician", "pediatrician", "paediatric", "pediatric", "paeds", "peds", "child specialist"],
};

export function matchDoctors<T extends { name: string }>(text: string, doctors: T[]): T[] {
  return doctors.filter((doctor) => {
    if (text.toLowerCase().includes(doctor.name.toLowerCase())) return true;
    const aliases = DOCTOR_ALIASES[doctor.name] ?? [];
    return aliases.some((alias) => {
      if (alias.includes(" ") || /[^\u0000-\u007f]/.test(alias)) return text.toLowerCase().includes(alias);
      return new RegExp(`\\b${alias}\\b`, "i").test(text);
    });
  });
}

export function ordinalOffer(text: string): number | null {
  const c = canon(text);
  if (c.length > 50) return null;
  if (/\b(first|1st|pehla|pehli)\b/.test(c)) return 0;
  if (/\b(second|2nd|doosra|dusra)\b/.test(c)) return 1;
  if (/\b(third|3rd|teesra|tisra)\b/.test(c)) return 2;
  if (/^(1|one)$/.test(c)) return 0;
  if (/^(2|two)$/.test(c)) return 1;
  if (/^(3|three)$/.test(c)) return 2;
  return null;
}
