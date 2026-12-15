import { DateTime, Settings } from "luxon";

Settings.defaultLocale = "en";

let lastStamp = 0;

export function getZone(): string {
  return process.env.CLINIC_TIMEZONE || "Asia/Karachi";
}

/** One clinic clock. Every relative date in the app comes from here. */
export function getClinicNow(): DateTime {
  const date = process.env.CLINIC_TODAY || "2026-12-15";
  const time = process.env.CLINIC_NOW_TIME || "09:00";
  const clock = time.length === 5 ? `${time}:00` : time;
  const dt = DateTime.fromISO(`${date}T${clock}`, { zone: getZone() });
  if (!dt.isValid) {
    throw new Error("Invalid clinic clock. Check CLINIC_TODAY and CLINIC_NOW_TIME.");
  }
  return dt;
}

export function statusHoldMs(): number {
  const raw = process.env.STATUS_HOLD_MS;
  if (raw === undefined || raw === "") return 800;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 800;
}

export function toClinicIso(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("yyyy-MM-dd'T'HH:mm:ssZZ");
}

export function stamp(): string {
  const now = Date.now();
  lastStamp = Math.max(now, lastStamp + 1);
  return DateTime.fromMillis(lastStamp).setZone(getZone()).toFormat("yyyy-MM-dd'T'HH:mm:ss.SSSZZ");
}
