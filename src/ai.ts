import { AI_DOWN_MESSAGE } from "./copy";
import { getClinicNow, getZone } from "./config";
import type { ActionName } from "./rules";

export type Intent = {
  action: ActionName;
  doctor: string | null;
  dateText: string | null;
  timeText: string | null;
  sameTime: boolean;
  forChild: boolean;
};

export type AiMessage = { role: "system" | "user" | "assistant"; content: string };

const ACTION_MAP: Record<string, ActionName> = {
  book: "book",
  schedule: "book",
  create: "book",
  booking: "book",
  reschedule: "reschedule",
  move: "reschedule",
  change: "reschedule",
  cancel: "cancel",
  list: "list",
  list_appointments: "list",
  list_doctors: "list_doctors",
  emergency: "emergency",
  privacy: "privacy",
  refuse: "privacy",
  confirm: "confirm",
  yes: "confirm",
  decline: "decline",
  no: "decline",
  reject: "decline",
  choose_slot: "choose_slot",
  choose: "choose_slot",
  clarify: "clarify",
  other: "clarify",
  unknown: "clarify",
};

export class AiError extends Error {
  code = "AI_UNAVAILABLE" as const;
}

function emptyToNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "null" || trimmed === "-") return null;
  return trimmed;
}

export function parseIntent(raw: string): Intent {
  const cleaned = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/i, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) throw new AiError("The AI assistant returned an unreadable response. Your appointments were not changed.");
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new AiError("The AI assistant returned an unreadable response. Your appointments were not changed.");
  }
  const actionRaw = String(json.action ?? json.intent ?? "clarify")
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, "_");
  return {
    action: ACTION_MAP[actionRaw] ?? "clarify",
    doctor: emptyToNull(json.doctor),
    dateText: emptyToNull(json.dateText ?? json.date),
    timeText: emptyToNull(json.timeText ?? json.time),
    sameTime: Boolean(json.sameTime),
    forChild: Boolean(json.forChild),
  };
}

export function buildAiMessages(input: {
  text: string;
  history: { role: string; content: string }[];
  doctors: { name: string; speciality: string; days: string; hours: string }[];
  appointments: { label: string }[];
  pending: string | null;
  offers: string[];
}): AiMessage[] {
  const now = getClinicNow();
  const system = [
    "You classify one clinic chat message as JSON. You do not decide if a slot is free and you do not book, move, or cancel anything.",
    `Clinic now: ${now.toFormat("cccc d LLLL yyyy HH:mm")} (${getZone()}).`,
    "Copy the patient's date words into dateText (Friday, tomorrow, kal, parson, day after tomorrow). Do not convert those words into a calendar date.",
    "If the patient writes Urdu in Arabic script, put the English word in dateText and timeText. جمعہ is Friday, جمعرات is Thursday, بدھ is Wednesday, منگل is Tuesday, پیر is Monday, ہفتہ is Saturday, اتوار is Sunday, کل is tomorrow, پرسوں is the day after tomorrow, آج is today. گیارہ بجے is 11. Never put Urdu script or a date like 2026-12-18 in those fields.",
    "If they are busy on one day and want another day, dateText is the day they want, not the day they are busy.",
    "Doctors:",
    ...input.doctors.map((doctor) => `- ${doctor.name}, ${doctor.speciality}, ${doctor.days}, ${doctor.hours}`),
    "This patient's own appointments:",
    ...(input.appointments.length ? input.appointments.map((item) => `- ${item.label}`) : ["- none"]),
    input.pending ? `A confirmation is waiting: ${input.pending}` : "A confirmation is waiting: no",
    input.offers.length ? `Offered slots:\n${input.offers.map((offer) => `- ${offer}`).join("\n")}` : "Offered slots: none",
    'Return only {"action","doctor","dateText","timeText","sameTime","forChild"}.',
    "action is one of: book, reschedule, cancel, list, list_doctors, emergency, privacy, confirm, decline, choose_slot, clarify.",
    'Example: "I\'m busy the day after tomorrow, move my appointment to Friday, same time" -> {"action":"reschedule","doctor":null,"dateText":"Friday","timeText":null,"sameTime":true,"forChild":false}',
    'Example: "Book me with the dentist on Wednesday at 4" -> {"action":"book","doctor":"dentist","dateText":"Wednesday","timeText":"4","sameTime":false,"forChild":false}',
    'Example: "parson busy hoon, Friday kar do" -> {"action":"reschedule","doctor":null,"dateText":"Friday","timeText":null,"sameTime":true,"forChild":false}',
    "Chest pain, trouble breathing, or any emergency is action emergency. Never book it.",
    "Asking for another patient's appointments is action privacy.",
    "No diagnosis and no medicines.",
  ].join("\n");

  const history: AiMessage[] = input.history.slice(-8).map((message) => ({
    role: message.role === "assistant" ? "assistant" : "user",
    content: message.content.slice(0, 500),
  }));

  return [{ role: "system", content: system }, ...history, { role: "user", content: input.text.slice(0, 2000) }];
}

type Handler = (messages: AiMessage[]) => Promise<Intent>;
let testHandler: Handler | null = null;

export function setAiHandlerForTests(handler: Handler | null) {
  testHandler = handler;
}

type Provider = { baseUrl: string; apiKey: string; model: string; googKey?: boolean };

function providers(): Provider[] {
  const list: Provider[] = [];
  const gemini = process.env.GEMINI_API_KEY?.trim();
  if (gemini) {
    list.push({
      baseUrl: (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
      apiKey: gemini,
      model: process.env.GEMINI_MODEL || "gemini-3.5-flash-lite",
      googKey: true,
    });
  }
  const primary = process.env.OPENROUTER_API_KEY?.trim();
  if (primary) {
    list.push({
      baseUrl: (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/$/, ""),
      apiKey: primary,
      model: process.env.OPENROUTER_MODEL || "meta-llama/llama-3.3-70b-instruct:free",
    });
  }
  const backup = process.env.BACKUP_API_KEY?.trim();
  if (backup) {
    list.push({
      baseUrl: (process.env.BACKUP_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, ""),
      apiKey: backup,
      model: process.env.BACKUP_MODEL || "llama-3.3-70b-versatile",
    });
  }
  return list;
}

async function postChat(provider: Provider, body: unknown): Promise<{ ok: true; content: string } | { ok: false; status: number }> {
  let response: Response;
  try {
    response = await fetch(`${provider.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": process.env.APP_URL || "http://localhost:3001",
        "X-Title": "ShifaCare Clinic Booking",
        ...(provider.googKey ? { "x-goog-api-key": provider.apiKey } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    return { ok: false, status: 0 };
  }
  if (!response.ok) return { ok: false, status: response.status };
  const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const content = json.choices?.[0]?.message?.content;
  if (!content) return { ok: false, status: 502 };
  return { ok: true, content };
}

async function callProvider(provider: Provider, messages: AiMessage[]): Promise<string> {
  const base = { model: provider.model, temperature: 0, max_tokens: 400, messages };
  const withJson = await postChat(provider, { ...base, response_format: { type: "json_object" } });
  if (withJson.ok) return withJson.content;
  if (withJson.status === 401 || withJson.status === 403) {
    throw new AiError("The AI API key was rejected. Your appointments were not changed.");
  }
  if (withJson.status === 400 || withJson.status === 422) {
    const plain = await postChat(provider, base);
    if (plain.ok) return plain.content;
    throw new AiError(`The AI assistant is unavailable (${plain.status}). Your appointments were not changed.`);
  }
  throw new AiError(
    withJson.status === 0
      ? AI_DOWN_MESSAGE
      : `The AI assistant is unavailable (${withJson.status}). Your appointments were not changed.`
  );
}

export async function requestIntent(messages: AiMessage[]): Promise<Intent> {
  if (testHandler) return testHandler(messages);
  const list = providers();
  if (!list.length) {
    throw new AiError("The AI service is not configured. Add GEMINI_API_KEY on the server. Your appointments were not changed.");
  }
  let last: Error = new AiError(AI_DOWN_MESSAGE);
  for (const provider of list) {
    try {
      return parseIntent(await callProvider(provider, messages));
    } catch (error) {
      last = error instanceof Error ? error : new AiError(AI_DOWN_MESSAGE);
    }
  }
  throw last;
}
