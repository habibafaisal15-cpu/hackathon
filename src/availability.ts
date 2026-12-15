import { DateTime } from "luxon";
import {
  alreadyYoursMessage,
  closedMessage,
  misalignedMessage,
  notWorkingMessage,
  outsideHoursMessage,
  pastMessage,
  takenMessage,
} from "./copy";
import { getClinicNow, toClinicIso } from "./config";
import { db } from "./db";
import { formatFull, formatList, formatShort, formatTime, hm, parseClinicIso } from "./format";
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

export function hoursLabel(doctor: DoctorRecord): string {
  const first = doctor.schedules[0];
  if (!first) return "";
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
  const booked = await db().appointment.findMany({
    where: { doctorId: doctor.id, status: "BOOKED" },
  });
  const taken = new Set(
    booked
      .filter((row) => row.id !== ignoreAppointmentId)
      .map((row) => parseClinicIso(row.startAt).toMillis())
  );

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

  return { ok: true, startAt: toClinicIso(start) };
}
