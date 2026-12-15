import { DateTime } from "luxon";
import {
  alreadyYoursMessage,
  blockedMessage,
  closedMessage,
  misalignedMessage,
  notWorkingMessage,
  outsideHoursMessage,
  pastMessage,
  takenMessage,
} from "./copy";
import { getClinicNow, toClinicIso } from "./config";
import { db } from "./db";
import { formatFull, formatList, formatShort, formatTime, hm, parseClinicIso, sameMoment } from "./format";
import type { Offer } from "./types";

export type DoctorRecord = {
  id: string;
  name: string;
  speciality: string;
  email: string;
  schedules: { dayOfWeek: number; startMin: number; endMin: number }[];
};

const SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function dayList(doctor: DoctorRecord): string {
  const days = doctor.schedules.map((row) => row.dayOfWeek).sort((a, b) => a - b);
  if (!days.length) return "no days";
  const consecutive = days.every((day, index) => index === 0 || day === days[index - 1] + 1);
  if (consecutive && days.length >= 3) return `${SHORT[days[0]]}–${SHORT[days[days.length - 1]]}`;
  return days.map((day) => SHORT[day]).join(", ");
}

const DAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function hoursLabel(doctor: DoctorRecord): string {
  const first = doctor.schedules[0];
  if (!first) return "no hours";
  const same = doctor.schedules.every((row) => row.startMin === first.startMin && row.endMin === first.endMin);
  if (!same) return "hours vary by day";
  return `${hm(first.startMin)}–${hm(first.endMin)}`;
}

export function lastSlotLabel(doctor: DoctorRecord): string {
  const first = doctor.schedules[0];
  if (!first) return "";
  return hm(first.endMin - 30);
}

export async function loadDoctors(): Promise<DoctorRecord[]> {
  const rows = await db().doctor.findMany({
    include: { schedules: true },
    orderBy: { name: "asc" },
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    speciality: row.speciality,
    email: row.email,
    schedules: row.schedules
      .map((item) => ({ dayOfWeek: item.dayOfWeek, startMin: item.startMin, endMin: item.endMin }))
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek),
  }));
}

export function scheduleOn(doctor: DoctorRecord, day: DateTime) {
  if (day.weekday === 6 || day.weekday === 7) return undefined;
  return doctor.schedules.find((item) => item.dayOfWeek === day.weekday);
}

export function nextWorkingDay(doctor: DoctorRecord, fromDay: DateTime): DateTime | null {
  let cursor = fromDay.startOf("day").plus({ days: 1 });
  for (let i = 0; i < 21; i += 1) {
    if (scheduleOn(doctor, cursor)) return cursor;
    cursor = cursor.plus({ days: 1 });
  }
  return null;
}

function toOffer(doctor: DoctorRecord, slot: DateTime): Offer {
  return {
    doctorId: doctor.id,
    doctorName: doctor.name,
    startAt: toClinicIso(slot),
    fullLabel: formatFull(slot),
    timeLabel: formatTime(slot),
    shortLabel: formatShort(slot),
    listLabel: formatList(slot),
  };
}

export async function nearestOffers(
  doctor: DoctorRecord,
  target: DateTime,
  ignoreAppointmentId?: string | null
): Promise<Offer[]> {
  const now = getClinicNow();
  const until = now.plus({ days: 21 });
  const taken = await occupiedMillis(doctor.id, ignoreAppointmentId);

  const slots: DateTime[] = [];
  let cursor = now.startOf("day");
  while (cursor <= until) {
    const hours = scheduleOn(doctor, cursor);
    if (hours) {
      for (let minute = hours.startMin; minute + 30 <= hours.endMin; minute += 30) {
        const slot = cursor.set({
          hour: Math.floor(minute / 60),
          minute: minute % 60,
          second: 0,
          millisecond: 0,
        });
        if (slot < now) continue;
        if (taken.has(slot.toMillis())) continue;
        slots.push(slot);
      }
    }
    cursor = cursor.plus({ days: 1 });
  }

  return slots
    .map((slot) => ({ slot, distance: Math.abs(slot.toMillis() - target.toMillis()) }))
    .sort((a, b) => a.distance - b.distance || a.slot.toMillis() - b.slot.toMillis())
    .slice(0, 3)
    .map((item) => item.slot)
    .sort((a, b) => a.toMillis() - b.toMillis())
    .map((slot) => toOffer(doctor, slot));
}

export type Assessment =
  | { ok: true; startAt: string }
  | { ok: false; code: string; message: string; offers: Offer[] };

function slotOnDay(doctor: DoctorRecord, day: DateTime, minuteOfDay: number): boolean {
  const hours = scheduleOn(doctor, day);
  if (!hours) return false;
  if (minuteOfDay < hours.startMin || minuteOfDay + 30 > hours.endMin) return false;
  return minuteOfDay % 30 === 0;
}

export async function assessSlot(
  doctor: DoctorRecord,
  start: DateTime,
  options: { patientId: string; ignoreAppointmentId?: string | null }
): Promise<Assessment> {
  const now = getClinicNow();
  const day = start.startOf("day");
  const minuteOfDay = start.hour * 60 + start.minute;
  const aligned = start.second === 0 && start.millisecond === 0 && (start.minute === 0 || start.minute === 30);
  const free = () => nearestOffers(doctor, start, options.ignoreAppointmentId);

  if ((start.weekday === 6 || start.weekday === 7) && day >= now.startOf("day")) {
    const next = nextWorkingDay(doctor, day);
    const offers = await free();
    return { ok: false, code: "CLOSED", offers, message: closedMessage(doctor.name, start, next, offers) };
  }

  const hours = scheduleOn(doctor, start);
  if (!hours && day >= now.startOf("day")) {
    const next = nextWorkingDay(doctor, day);
    const offers = await free();
    return {
      ok: false,
      code: "NOT_WORKING",
      offers,
      message: notWorkingMessage(doctor.name, start, dayList(doctor), hoursLabel(doctor), next, offers),
    };
  }

  if (start < now) {
    const offers = await free();
    return { ok: false, code: "PAST", offers, message: pastMessage(offers, now.toFormat("ccc d LLL yyyy, HH:mm")) };
  }

  if (!aligned) {
    const offers = await free();
    return { ok: false, code: "MISALIGNED", offers, message: misalignedMessage(start, offers) };
  }

  if (!hours || !slotOnDay(doctor, start, minuteOfDay)) {
    const open = hours?.startMin ?? doctor.schedules[0]?.startMin ?? 0;
    const close = hours?.endMin ?? doctor.schedules[0]?.endMin ?? 0;
    const offers = await free();
    return {
      ok: false,
      code: "OUTSIDE_HOURS",
      offers,
      message: outsideHoursMessage(doctor.name, start, dayList(doctor), open, close, offers),
    };
  }

  const rows = await db().appointment.findMany({
    where: { doctorId: doctor.id, status: "BOOKED" },
  });
  const clash = rows.find(
    (row) => row.id !== options.ignoreAppointmentId && parseClinicIso(row.startAt).toMillis() === start.toMillis()
  );
  if (clash) {
    if (clash.patientId === options.patientId) {
      return { ok: false, code: "ALREADY_YOURS", offers: [], message: alreadyYoursMessage(doctor.name, start) };
    }
    const offers = await free();
    return { ok: false, code: "TAKEN", offers, message: takenMessage(doctor.name, start, offers) };
  }

  const closed = await db().timeOff.findMany({ where: { doctorId: doctor.id } });
  if (closed.some((row) => sameMoment(row.startAt, toClinicIso(start)))) {
    const offers = await free();
    return { ok: false, code: "BLOCKED", offers, message: blockedMessage(doctor.name, start, offers) };
  }

  return { ok: true, startAt: toClinicIso(start) };
}

async function occupiedMillis(doctorId: string, ignoreAppointmentId?: string | null): Promise<Set<number>> {
  const booked = await db().appointment.findMany({ where: { doctorId, status: "BOOKED" } });
  const blocked = await db().timeOff.findMany({ where: { doctorId } });
  const taken = new Set<number>();
  for (const row of booked) {
    if (row.id === ignoreAppointmentId) continue;
    taken.add(parseClinicIso(row.startAt).toMillis());
  }
  for (const row of blocked) taken.add(parseClinicIso(row.startAt).toMillis());
  return taken;
}

export type ScheduleDay = {
  dayOfWeek: number;
  day: string;
  start: string;
  end: string;
  lastSlot: string;
};

export function describeSchedule(doctor: DoctorRecord): ScheduleDay[] {
  return doctor.schedules.map((row) => ({
    dayOfWeek: row.dayOfWeek,
    day: DAY[row.dayOfWeek] ?? "",
    start: hm(row.startMin),
    end: hm(row.endMin),
    lastSlot: hm(row.endMin - 30),
  }));
}

export type ScheduleInput = { dayOfWeek: number; start: string; end: string };

function parseClock(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const minute = Number(match[2]);
  if (minute !== 0 && minute !== 30) return null;
  return Number(match[1]) * 60 + minute;
}

export function parseScheduleUpdate(
  days: ScheduleInput[]
): { ok: true; days: { dayOfWeek: number; startMin: number; endMin: number }[] } | { ok: false; message: string } {
  if (!days.length) return { ok: false, message: "Add at least one working day." };
  if (days.length > 5) return { ok: false, message: "A doctor can work Monday to Friday only." };
  const seen = new Set<number>();
  const parsed: { dayOfWeek: number; startMin: number; endMin: number }[] = [];
  for (const day of days) {
    if (!Number.isInteger(day.dayOfWeek) || day.dayOfWeek < 1 || day.dayOfWeek > 5) {
      return { ok: false, message: "Choose Monday to Friday. The clinic is closed on Saturday and Sunday." };
    }
    if (seen.has(day.dayOfWeek)) return { ok: false, message: "Each weekday can only be listed once." };
    seen.add(day.dayOfWeek);
    const startMin = parseClock(day.start);
    const endMin = parseClock(day.end);
    if (startMin === null || endMin === null) {
      return { ok: false, message: "Use times like 10:00 or 10:30." };
    }
    if (startMin < 8 * 60 || endMin > 20 * 60) {
      return { ok: false, message: "Working hours must stay between 08:00 and 20:00." };
    }
    if (endMin - startMin < 60) {
      return { ok: false, message: "Each working day needs at least one hour, so the last slot can start 30 minutes before you finish." };
    }
    parsed.push({ dayOfWeek: day.dayOfWeek, startMin, endMin });
  }
  parsed.sort((a, b) => a.dayOfWeek - b.dayOfWeek);
  return { ok: true, days: parsed };
}

export async function listOpenSlots(doctor: DoctorRecord, dayCount = 7): Promise<Offer[]> {
  const now = getClinicNow();
  const until = now.startOf("day").plus({ days: dayCount });
  const taken = await occupiedMillis(doctor.id);
  const slots: DateTime[] = [];
  let cursor = now.startOf("day");
  while (cursor < until) {
    const hours = scheduleOn(doctor, cursor);
    if (hours) {
      for (let minute = hours.startMin; minute + 30 <= hours.endMin; minute += 30) {
        const slot = cursor.set({
          hour: Math.floor(minute / 60),
          minute: minute % 60,
          second: 0,
          millisecond: 0,
        });
        if (slot < now) continue;
        if (taken.has(slot.toMillis())) continue;
        slots.push(slot);
      }
    }
    cursor = cursor.plus({ days: 1 });
  }
  return slots.map((slot) => toOffer(doctor, slot));
}

export async function listClosedSlots(doctor: DoctorRecord, dayCount = 7): Promise<Offer[]> {
  const now = getClinicNow();
  const until = now.startOf("day").plus({ days: dayCount });
  const rows = await db().timeOff.findMany({ where: { doctorId: doctor.id } });
  return rows
    .map((row) => parseClinicIso(row.startAt))
    .filter((start) => start >= now && start < until)
    .sort((a, b) => a.toMillis() - b.toMillis())
    .map((start) => toOffer(doctor, start));
}

export async function setTimeOff(
  doctor: DoctorRecord,
  startAt: string,
  closed: boolean
): Promise<{ ok: true; startAt: string } | { ok: false; message: string }> {
  let start: DateTime;
  try {
    start = parseClinicIso(startAt);
  } catch {
    return { ok: false, message: "Choose a time from your free list." };
  }
  const now = getClinicNow();
  if (start < now) return { ok: false, message: "That time is already in the past." };
  const minuteOfDay = start.hour * 60 + start.minute;
  const aligned = start.second === 0 && start.millisecond === 0 && (start.minute === 0 || start.minute === 30);
  if (!aligned || !slotOnDay(doctor, start, minuteOfDay)) {
    return { ok: false, message: "That time is not inside your working hours." };
  }
  const canonical = toClinicIso(start);
  if (!closed) {
    await db().timeOff.deleteMany({ where: { doctorId: doctor.id, startAt: canonical } });
    return { ok: true, startAt: canonical };
  }
  const booked = await db().appointment.findMany({ where: { doctorId: doctor.id, status: "BOOKED" } });
  if (booked.some((row) => sameMoment(row.startAt, canonical))) {
    return { ok: false, message: "A patient is already booked then. That visit stays until the patient cancels it." };
  }
  await db().timeOff.upsert({
    where: { doctorId_startAt: { doctorId: doctor.id, startAt: canonical } },
    create: { doctorId: doctor.id, startAt: canonical },
    update: {},
  });
  return { ok: true, startAt: canonical };
}

export async function replaceSchedule(
  doctorId: string,
  days: { dayOfWeek: number; startMin: number; endMin: number }[]
): Promise<void> {
  await db().$transaction([
    db().schedule.deleteMany({ where: { doctorId } }),
    db().schedule.createMany({
      data: days.map((day) => ({ doctorId, dayOfWeek: day.dayOfWeek, startMin: day.startMin, endMin: day.endMin })),
    }),
  ]);
}

function insideHours(doctor: DoctorRecord, startAt: string): boolean {
  const start = parseClinicIso(startAt);
  return slotOnDay(doctor, start, start.hour * 60 + start.minute);
}

export async function keptVisitsOutsideHours(doctor: DoctorRecord): Promise<string[]> {
  const rows = await db().appointment.findMany({
    where: { doctorId: doctor.id, status: "BOOKED" },
    include: { patient: true },
  });
  return rows
    .filter((row) => !insideHours(doctor, row.startAt))
    .map((row) => `${row.patient.name} — ${formatFull(parseClinicIso(row.startAt))}`);
}

export async function dropClosedSlotsOutsideHours(doctor: DoctorRecord): Promise<void> {
  const rows = await db().timeOff.findMany({ where: { doctorId: doctor.id } });
  const stale = rows.filter((row) => !insideHours(doctor, row.startAt)).map((row) => row.id);
  if (stale.length) await db().timeOff.deleteMany({ where: { id: { in: stale } } });
}

