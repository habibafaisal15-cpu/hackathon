import { DateTime } from "luxon";
import { getClinicNow, getZone, toClinicIso } from "./config";

export function parseClinicIso(iso: string): DateTime {
  const dt = DateTime.fromISO(iso, { setZone: true }).setZone(getZone());
  if (!dt.isValid) throw new Error(`Bad datetime: ${iso}`);
  return dt;
}

export function sameMoment(a: string, b: string): boolean {
  return parseClinicIso(a).toMillis() === parseClinicIso(b).toMillis();
}

export function formatFull(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("cccc d LLLL yyyy 'at' HH:mm");
}

export function formatFullDate(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("cccc d LLLL yyyy");
}

export function formatList(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("ccc d LLL yyyy, HH:mm");
}

export function formatShort(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("ccc d LLL HH:mm");
}

export function formatTime(dt: DateTime): string {
  return dt.setZone(getZone()).toFormat("HH:mm");
}

export function formatBanner(): string {
  return `Clinic date: ${getClinicNow().toFormat("ccc d LLL yyyy")}`;
}

export function hm(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function atTime(day: DateTime, hour: number, minute: number): DateTime {
  return day.setZone(getZone()).startOf("day").set({ hour, minute, second: 0, millisecond: 0 });
}

export function timeLabel(hour: number, minute: number): string {
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export function patientLabel(name: string, forChild: boolean): string {
  return forChild ? `${name} (for her child)` : name;
}

export { toClinicIso };
