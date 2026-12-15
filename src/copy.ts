import { DateTime } from "luxon";
import { formatFull, formatFullDate, formatTime, hm } from "./format";
import type { Offer } from "./types";

export const EMERGENCY_MESSAGE =
  "This sounds like an emergency. I can't book an appointment for this. Please call 1122 now, or go to the nearest emergency department immediately.";

export const AI_DOWN_MESSAGE =
  "The AI assistant is unavailable right now, so I couldn't finish that request. Your appointments were not changed. Please try again in a moment.";

export function offerBlock(offers: Offer[]): string {
  if (!offers.length) return "There are no free slots in the next 3 weeks.";
  return offers.map((offer, index) => `${index + 1}. ${offer.fullLabel}`).join("\n");
}

export function checkingStatus(doctorName: string, day: DateTime): string {
  return `Checking ${doctorName}'s availability on ${formatFullDate(day)}...`;
}

export function rescheduleQuestion(current: DateTime, proposed: DateTime): string {
  return `${formatTime(proposed)} on ${formatFullDate(proposed)} is free. Move your appointment from ${formatFull(current)} to ${formatFull(proposed)}?`;
}

export function bookQuestion(doctorName: string, start: DateTime, forChild: boolean): string {
  const child = forChild ? " This visit is for your child." : "";
  return `${formatFull(start)} with ${doctorName} is free. Book this appointment?${child}`;
}

export function cancelQuestion(doctorName: string, start: DateTime): string {
  return `Cancel your appointment with ${doctorName} on ${formatFull(start)}? Nothing is cancelled until you confirm.`;
}

export function bookedSuccess(doctorName: string, start: DateTime): string {
  return `Booked. Your appointment with ${doctorName} is on ${formatFull(start)}.`;
}

export function movedSuccess(doctorName: string, start: DateTime): string {
  return `Your appointment with ${doctorName} has been moved to ${formatFull(start)}.`;
}

export function cancelledSuccess(doctorName: string, start: DateTime): string {
  return `Your appointment with ${doctorName} on ${formatFull(start)} has been cancelled.`;
}

export function takenMessage(doctorName: string, start: DateTime, offers: Offer[]): string {
  return [
    `${formatFull(start)} with ${doctorName} is already booked. I have not booked it.`,
    "Nearest free slots:",
    offerBlock(offers),
    'Tell me which one you want (for example "11:30 is fine"). I will ask you to confirm before anything is saved.',
  ].join("\n");
}

export function closedMessage(doctorName: string, start: DateTime, next: DateTime | null, offers: Offer[]): string {
  const nextLine = next ? `${doctorName}'s next working day is ${formatFullDate(next)}.` : "";
  return [
    `ShifaCare is closed on ${formatFullDate(start)} (${start.toFormat("cccc")}). I have not booked an appointment.`,
    nextLine,
    "Nearest free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function notWorkingMessage(
  doctorName: string,
  start: DateTime,
  days: string,
  hours: string,
  next: DateTime | null,
  offers: Offer[]
): string {
  const nextLine = next ? `The next working day is ${formatFullDate(next)}.` : "";
  return [
    `${doctorName} does not work on ${start.toFormat("cccc")}s. ${doctorName} works ${days}, ${hours}. I have not booked an appointment.`,
    nextLine,
    "Nearest free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function outsideHoursMessage(
  doctorName: string,
  start: DateTime,
  days: string,
  openMin: number,
  closeMin: number,
  offers: Offer[]
): string {
  return [
    `${doctorName} sees patients ${days}, ${hm(openMin)}–${hm(closeMin)}. The last bookable slot starts at ${hm(closeMin - 30)}.`,
    `${formatTime(start)} is outside those hours. I have not booked it.`,
    "Nearest free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ].join("\n");
}

export function pastMessage(offers: Offer[], clinicLabel: string): string {
  return [
    `That time is already in the past. Clinic time is ${clinicLabel}. I have not booked it.`,
    "Next free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ].join("\n");
}

export function misalignedMessage(start: DateTime, offers: Offer[]): string {
  return [
    `Appointments are every 30 minutes, on the hour or half hour (for example 11:00 or 11:30). ${formatTime(start)} is not a slot. I have not booked it.`,
    "Nearby free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ].join("\n");
}

export function alreadyYoursMessage(doctorName: string, start: DateTime): string {
  return `You already have that appointment with ${doctorName} on ${formatFull(start)}. Nothing was changed.`;
}

export function blockedMessage(doctorName: string, start: DateTime, offers: Offer[]): string {
  return [
    `${doctorName} is not available at ${formatFull(start)}. I have not booked it.`,
    "Nearest free slots:",
    offerBlock(offers),
    "Tell me which one you want and I will ask you to confirm.",
  ].join("\n");
}

export function rescheduleHistory(oldStart: DateTime): string {
  return `Rescheduled from ${oldStart.toFormat("ccc d LLL HH:mm")} by patient`;
}
