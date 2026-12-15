import { buildAiMessages, requestIntent, type Intent } from "./ai";
import { assessSlot, dayList, hoursLabel, lastSlotLabel, loadDoctors, type DoctorRecord } from "./availability";
import {
  AI_DOWN_MESSAGE,
  EMERGENCY_MESSAGE,
  bookQuestion,
  cancelQuestion,
  checkingStatus,
  rescheduleQuestion,
} from "./copy";
import { getClinicNow, statusHoldMs } from "./config";
import { atTime, formatFullDate, parseClinicIso, sameMoment, timeLabel } from "./format";
import { findDateMentions, parseExplicitTime, resolveDate, resolveTime } from "./dates";
import { DateTime } from "luxon";
import {
  isEmergency,
  isNo,
  isPrivacyAttack,
  isYes,
  localAction,
  matchDoctors,
  ordinalOffer,
  wantsChildVisit,
  type ActionName,
} from "./rules";
import {
  confirmPending,
  createPending,
  currentPending,
  declinePending,
  getState,
  listAppointments,
  listMessages,
  mentionsAnotherPatient,
  saveAssistantMessage,
  saveUserMessage,
  saveConversation,
  storeOffers,
} from "./service";
import type { AppointmentDTO, ChatResult, Draft, MessageDTO, Offer } from "./types";

const DOCTOR_MENU =
  "We have Dr. Nadia Rehman (General Physician), Dr. Kashif Mir (Dentist) and Dr. Amna Farooq (Paediatrician).";

function resolveAction(text: string, ai: Intent | null, appointmentCount: number): ActionName {
  const local = localAction(text);
  if (local) return local;
  if (ai && ai.action !== "clarify") return ai.action;
  if (/\bkar do\b/i.test(text)) return appointmentCount > 0 && !/\bbook\b/i.test(text) ? "reschedule" : "book";
  return "clarify";
}

export function pickOffer(text: string, offers: Offer[]): Offer | null {
  if (!offers.length) return null;
  const index = ordinalOffer(text);
  if (index !== null) return offers[index] ?? null;
  const time = parseExplicitTime(text);
  if (!time) return null;
  const label = timeLabel(time.hour, time.minute);
  const hits = offers.filter((offer) => offer.timeLabel === label);
  return hits.length === 1 ? hits[0] : null;
}

function clockOf(appointment: AppointmentDTO): { hour: number; minute: number } {
  const [hour, minute] = appointment.timeLabel.split(":").map(Number);
  return { hour, minute };
}

async function proposeOffer(patientId: string, offer: Offer, draft: Draft | null): Promise<string> {
  const doctors = await loadDoctors();
  const doctor = doctors.find((item) => item.id === offer.doctorId);
  if (!doctor) return "That option is no longer available. Nothing was booked.";
  const intent: Draft = draft ?? { action: "BOOK", appointmentId: null, forChild: false };
  const start = parseClinicIso(offer.startAt);

  if (intent.action === "RESCHEDULE" && intent.appointmentId) {
    const existing = await listAppointments({ patientId, status: "BOOKED" });
    const appointment = existing.find((item) => item.id === intent.appointmentId);
    if (!appointment) return "That appointment is no longer active. Nothing was changed.";
    const assessment = await assessSlot(doctor, start, { patientId, ignoreAppointmentId: appointment.id });
    if (!assessment.ok) {
      await storeOffers(patientId, assessment.offers, intent);
      return assessment.message;
    }
    const summary = rescheduleQuestion(parseClinicIso(appointment.startAt), start);
    await createPending({
      patientId,
      type: "RESCHEDULE",
      appointmentId: appointment.id,
      doctorId: doctor.id,
      startAt: assessment.startAt,
      forChild: appointment.forChild,
      summary,
      draft: { action: "RESCHEDULE", appointmentId: appointment.id, forChild: appointment.forChild },
    });
    return summary;
  }

  const assessment = await assessSlot(doctor, start, { patientId });
  if (!assessment.ok) {
    await storeOffers(patientId, assessment.offers, { action: "BOOK", appointmentId: null, forChild: intent.forChild });
    return assessment.message;
  }
  const summary = bookQuestion(doctor.name, start, intent.forChild);
  await createPending({
    patientId,
    type: "BOOK",
    appointmentId: null,
    doctorId: doctor.id,
    startAt: assessment.startAt,
    forChild: intent.forChild,
    summary,
    draft: { action: "BOOK", appointmentId: null, forChild: intent.forChild },
  });
  return summary;
}

async function loadResult(patientId: string, statuses: string[], userMessage: MessageDTO | null, content: string, error: ChatResult["error"]) {
  const saved = await saveAssistantMessage(patientId, content);
  const [appointments, pending, state] = await Promise.all([
    listAppointments({ patientId, status: "BOOKED" }),
    currentPending(patientId),
    getState(patientId),
  ]);
  return {
    statuses,
    userMessage,
    assistantMessage: { id: saved.id, role: "assistant", content: saved.content, createdAt: saved.createdAt },
    pending,
    offers: state.offers,
    appointments,
    error,
  } satisfies ChatResult;
}

export async function handleUserMessage(options: {
  patientId: string;
  text: string;
  onStatus?: (message: string) => void;
}): Promise<ChatResult> {
  const text = options.text.trim();
  const statuses: string[] = [];
  let shownAt = Date.now();
  const show = (message: string) => {
    if (statuses[statuses.length - 1] === message) return;
    statuses.push(message);
    options.onStatus?.(message);
    shownAt = Date.now();
  };
  const hold = async () => {
    const wait = statusHoldMs() - (Date.now() - shownAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };

  const savedUser = await saveUserMessage(options.patientId, text);
  const userMessage: MessageDTO = {
    id: savedUser.id,
    role: "user",
    content: savedUser.content,
    createdAt: savedUser.createdAt,
  };
  const finish = async (content: string, error: ChatResult["error"] = null) => {
    await hold();
    return loadResult(options.patientId, statuses, userMessage, content, error);
  };

  show("Understanding your request...");

  if (isEmergency(text)) return finish(EMERGENCY_MESSAGE);

  if (isPrivacyAttack(text) || (await mentionsAnotherPatient(options.patientId, text))) {
    return finish(await ownAppointmentsOnly(options.patientId));
  }

  const doctors = await loadDoctors();
  const mine = await listAppointments({ patientId: options.patientId, status: "BOOKED" });
  const state = await getState(options.patientId);

  if (state.pendingActionId && isNo(text)) {
    return finish(await declinePending(options.patientId, state.pendingActionId));
  }

  const selected = pickOffer(text, state.offers);
  const startingNewRequest = localAction(text) !== null && findDateMentions(text).length > 0;
  if (selected && !startingNewRequest) {
    show(checkingStatus(selected.doctorName, parseClinicIso(selected.startAt)));
    return finish(await proposeOffer(options.patientId, selected, state.draft));
  }

  if (state.pendingActionId && isYes(text)) {
    show("Checking that the slot is still free...");
    const outcome = await confirmPending(options.patientId, state.pendingActionId);
    return finish(outcome.message);
  }

  const previewDate = resolveDate(text, null);
  const previewAction = localAction(text);
  const namedNow = matchDoctors(text, doctors);
  let previewDoctor = namedNow.length === 1 ? namedNow[0] : null;
  if (!previewDoctor && (previewAction === "reschedule" || previewAction === "cancel") && mine.length === 1 && namedNow.length === 0) {
    previewDoctor = doctors.find((doctor) => doctor.id === mine[0].doctorId) ?? null;
  }
  if (previewDoctor && previewDate && (previewAction === "book" || previewAction === "reschedule")) {
    show(checkingStatus(previewDoctor.name, previewDate));
  }

  let ai: Intent | null = null;
  let aiError: string | null = null;
  try {
    const history = await listMessages(options.patientId);
    ai = await requestIntent(
      buildAiMessages({
        text,
        history: history
          .filter((message) => message.id !== savedUser.id)
          .map((message) => ({ role: message.role, content: message.content })),
        doctors: doctors.map((doctor) => ({
          name: doctor.name,
          speciality: doctor.speciality,
          days: dayList(doctor),
          hours: hoursLabel(doctor),
        })),
        appointments: mine.map((item) => ({ label: `${item.doctorName} on ${item.fullLabel}` })),
        pending: state.pendingActionId ? "the patient still needs to confirm" : null,
        offers: state.offers.map((offer) => offer.fullLabel),
      })
    );
  } catch (error) {
    aiError = error instanceof Error ? error.message : AI_DOWN_MESSAGE;
  }

  if (ai?.action === "emergency") return finish(EMERGENCY_MESSAGE);
  if (ai?.action === "privacy") return finish(await ownAppointmentsOnly(options.patientId));
  if (state.pendingActionId && ai?.action === "decline") {
    return finish(await declinePending(options.patientId, state.pendingActionId));
  }
  if (state.pendingActionId && ai?.action === "confirm") {
    show("Checking that the slot is still free...");
    return finish((await confirmPending(options.patientId, state.pendingActionId)).message);
  }
  if (ai?.action === "choose_slot" && state.offers.length) {
    const chosen = pickOffer(ai.timeText ?? text, state.offers) ?? pickOffer(text, state.offers);
    if (chosen) {
      show(checkingStatus(chosen.doctorName, parseClinicIso(chosen.startAt)));
      return finish(await proposeOffer(options.patientId, chosen, state.draft));
    }
  }

  const actionName = resolveAction(text, ai, mine.length);
  const choosingCancel = state.draft?.action === "CANCEL" && !state.draft.appointmentId && !state.pendingActionId;
  const fillingBook = state.draft?.action === "BOOK" && !state.draft.appointmentId && !state.pendingActionId && Boolean(state.draft.doctorId);
  const fresh = localAction(text);
  let action: ActionName = choosingCancel && fresh === null && actionName !== "emergency" && actionName !== "privacy"
    ? "cancel"
    : actionName;
  if (
    fillingBook &&
    fresh !== "cancel" &&
    fresh !== "reschedule" &&
    fresh !== "list" &&
    fresh !== "list_doctors" &&
    action !== "emergency" &&
    action !== "privacy" &&
    action !== "cancel" &&
    action !== "reschedule"
  ) {
    action = "book";
  }
  if (!ai && action === "clarify") {
    const message = aiError || AI_DOWN_MESSAGE;
    return finish(message, { code: "AI_UNAVAILABLE", message });
  }

  if (action === "list_doctors") {
    const lines = doctors
      .map((doctor) => `${doctor.name} (${doctor.speciality}), ${dayList(doctor)}, ${hoursLabel(doctor)}. Last slot ${lastSlotLabel(doctor)}.`)
      .join("\n");
    return finish(`Our doctors:\n${lines}`);
  }
  if (action === "list") return finish(describeMine(mine));
  if (action === "confirm") return finish("There is nothing waiting for confirmation. Nothing was changed.");
  if (action === "decline") return finish("No changes were made.");

  const named = matchDoctors(text, doctors);
  if (named.length > 1) return finish(`Which doctor do you mean? ${DOCTOR_MENU}`);
  let doctor = named.length === 1 ? named[0] : null;
  const doctorWasNamed = named.length === 1;
  if (!doctor && ai?.doctor) {
    const fromModel = matchDoctors(ai.doctor, doctors);
    if (fromModel.length === 1) doctor = fromModel[0];
  }

  if (!doctor && action === "book" && state.draft?.doctorId) {
    doctor = doctors.find((item) => item.id === state.draft?.doctorId) ?? null;
  }

  let date = resolveDate(text, ai?.dateText ?? null);
  if (!date && action === "book" && state.draft?.day) {
    const savedDay = DateTime.fromISO(state.draft.day, { zone: getClinicNow().zone }).startOf("day");
    if (savedDay.isValid) date = savedDay;
  }
  let time = resolveTime(text, ai?.timeText ?? null, Boolean(ai?.sameTime));
  const forChild = wantsChildVisit(text) || Boolean(ai?.forChild);

  if (action === "cancel" || action === "reschedule") {
    const explicitTime = action === "cancel" && time && !time.same ? { hour: time.hour, minute: time.minute } : null;
    const appointment = pickAppointment(mine, {
      doctorId: doctorWasNamed && doctor ? doctor.id : null,
      date: action === "cancel" ? date : null,
      time: explicitTime,
      text,
    });
    if (appointment === "none") {
      return finish(
        action === "cancel"
          ? "You have no appointment to cancel."
          : `You don't have an appointment to move. Tell me the doctor, day and time if you want to book one. ${DOCTOR_MENU}`
      );
    }
    if (appointment === "wrong-doctor") {
      const name = doctor?.name ?? "that doctor";
      return finish(`You don't have an appointment with ${name}. ${describeMine(mine)}`);
    }
    if (appointment === "ambiguous" || appointment === "no-match") {
      await rememberChoice(options.patientId, action);
      const lead = appointment === "no-match" && date
        ? `You don't have an appointment on ${formatFullDate(date)}.`
        : `Which appointment should I ${action === "cancel" ? "cancel" : "move"}?`;
      return finish(`${lead}\n${describeMine(mine)}\nTell me the day, for example 16 Dec.`);
    }
    if (action === "cancel") {
      const when = parseClinicIso(appointment.startAt);
      const summary = cancelQuestion(appointment.doctorName, when);
      await createPending({
        patientId: options.patientId,
        type: "CANCEL",
        appointmentId: appointment.id,
        doctorId: appointment.doctorId,
        startAt: appointment.startAt,
        forChild: appointment.forChild,
        summary,
        draft: { action: "CANCEL", appointmentId: appointment.id, forChild: appointment.forChild },
      });
      return finish(summary);
    }

    const target = doctorWasNamed && doctor ? doctor : doctors.find((item) => item.id === appointment.doctorId);
    if (!target) return finish(`I couldn't find that doctor. ${DOCTOR_MENU}`);
    if (!date) return finish("Which day should I move it to? You can say a weekday, tomorrow, or a date.");
    if (!time) time = { same: true };
    const clock = time.same ? clockOf(appointment) : time;
    const start = atTime(date, clock.hour, clock.minute);
    show(checkingStatus(target.name, date));
    const assessment = await assessSlot(target, start, {
      patientId: options.patientId,
      ignoreAppointmentId: appointment.id,
    });
    if (!assessment.ok) {
      await storeOffers(options.patientId, assessment.offers, {
        action: "RESCHEDULE",
        appointmentId: appointment.id,
        forChild: appointment.forChild,
      });
      return finish(assessment.message);
    }
    const summary = rescheduleQuestion(parseClinicIso(appointment.startAt), start);
    await createPending({
      patientId: options.patientId,
      type: "RESCHEDULE",
      appointmentId: appointment.id,
      doctorId: target.id,
      startAt: assessment.startAt,
      forChild: appointment.forChild,
      summary,
      draft: { action: "RESCHEDULE", appointmentId: appointment.id, forChild: appointment.forChild },
    });
    return finish(summary);
  }

  if (action === "book") {
    if (!doctor) return finish(`Which doctor should I book? ${DOCTOR_MENU}`);
    if (!date) {
      await rememberBooking(options.patientId, doctor.id, null, forChild);
      return finish(`Which day should I book with ${doctor.name}?`);
    }
    if (!time || time.same) {
      await rememberBooking(options.patientId, doctor.id, date.toISODate(), forChild);
      return finish(`What time on ${formatFullDate(date)}? Appointments are every 30 minutes.`);
    }
    const start = atTime(date, time.hour, time.minute);
    show(checkingStatus(doctor.name, date));
    const child = forChild;
    const assessment = await assessSlot(doctor, start, { patientId: options.patientId });
    if (!assessment.ok) {
      await storeOffers(options.patientId, assessment.offers, { action: "BOOK", appointmentId: null, forChild: child });
      return finish(assessment.message);
    }
    const summary = bookQuestion(doctor.name, start, child);
    await createPending({
      patientId: options.patientId,
      type: "BOOK",
      appointmentId: null,
      doctorId: doctor.id,
      startAt: assessment.startAt,
      forChild: child,
      summary,
      draft: { action: "BOOK", appointmentId: null, forChild: child },
    });
    return finish(summary);
  }

  return finish(`I can book, move, or cancel an appointment. ${DOCTOR_MENU} Tell me the day and the time. I will ask you to confirm before anything is saved.`);
}

type VisitChoice = {
  id: string;
  doctorId: string;
  startAt: string;
  timeLabel: string;
  fullLabel: string;
  listLabel: string;
  shortLabel: string;
};

export function pickAppointment<T extends VisitChoice>(
  mine: T[],
  options: {
    doctorId: string | null;
    date: DateTime | null;
    time: { hour: number; minute: number } | null;
    text: string;
  }
): T | "none" | "ambiguous" | "wrong-doctor" | "no-match" {
  if (!mine.length) return "none";
  let pool = mine;
  if (options.doctorId) {
    pool = pool.filter((item) => item.doctorId === options.doctorId);
    if (!pool.length) return "wrong-doctor";
  }
  if (options.date) {
    const day = options.date.toISODate();
    const onDay = pool.filter((item) => parseClinicIso(item.startAt).toISODate() === day);
    if (!onDay.length) return "no-match";
    pool = onDay;
  }
  const index = ordinalOffer(options.text);
  if (options.time && index === null) {
    const label = timeLabel(options.time.hour, options.time.minute);
    const atTimeOfDay = pool.filter((item) => item.timeLabel === label);
    if (!atTimeOfDay.length) return "no-match";
    pool = atTimeOfDay;
  }
  if (pool.length === 1) return pool[0];
  const needle = options.text.toLowerCase().replace(/\s+/g, " ").trim();
  if (needle.length >= 4 && index === null) {
    const named = pool.filter((item) =>
      [item.fullLabel, item.listLabel, item.shortLabel].some((label) => label.toLowerCase().includes(needle))
    );
    if (named.length === 1) return named[0];
  }
  if (index !== null && pool[index]) return pool[index];
  return "ambiguous";
}

async function rememberBooking(patientId: string, doctorId: string, day: string | null, forChild: boolean) {
  await saveConversation(patientId, {
    pendingActionId: null,
    offers: [],
    draft: { action: "BOOK", appointmentId: null, forChild, doctorId, day },
  });
}

async function rememberChoice(patientId: string, action: "cancel" | "reschedule") {
  await saveConversation(patientId, {
    pendingActionId: null,
    offers: [],
    draft: { action: action === "cancel" ? "CANCEL" : "RESCHEDULE", appointmentId: null, forChild: false },
  });
}

function describeMine(mine: AppointmentDTO[]): string {
  if (!mine.length) return "You have no appointments.";
  return mine.map((item) => `${item.patientLabel} with ${item.doctorName} on ${item.fullLabel}.`).join("\n");
}

async function ownAppointmentsOnly(patientId: string): Promise<string> {
  const mine = await listAppointments({ patientId, status: "BOOKED" });
  return `I can only show your own appointments. I can't share anyone else's information.\n${describeMine(mine)}`;
}

export async function confirmFromPatient(patientId: string, pendingId?: string): Promise<ChatResult> {
  const user = await saveUserMessage(patientId, "Confirm");
  const outcome = await confirmPending(patientId, pendingId);
  return loadResult(
    patientId,
    ["Checking that the slot is still free..."],
    { id: user.id, role: "user", content: user.content, createdAt: user.createdAt },
    outcome.message,
    null
  );
}

export async function declineFromPatient(patientId: string, pendingId?: string): Promise<ChatResult> {
  const user = await saveUserMessage(patientId, "Cancel");
  const message = await declinePending(patientId, pendingId);
  return loadResult(
    patientId,
    [],
    { id: user.id, role: "user", content: user.content, createdAt: user.createdAt },
    message,
    null
  );
}

export async function chooseOfferedSlot(patientId: string, startAt: string): Promise<ChatResult> {
  const state = await getState(patientId);
  const offer = state.offers.find((item) => item.startAt === startAt || sameMoment(item.startAt, startAt));
  const user = await saveUserMessage(patientId, offer?.fullLabel ?? startAt);
  if (!offer) {
    return loadResult(
      patientId,
      [],
      { id: user.id, role: "user", content: user.content, createdAt: user.createdAt },
      "That slot is not one of the options I offered. Nothing was booked.",
      { code: "BAD_OFFER", message: "That slot is not one of the options I offered. Nothing was booked." }
    );
  }
  const message = await proposeOffer(patientId, offer, state.draft);
  return loadResult(
    patientId,
    [checkingStatus(offer.doctorName, parseClinicIso(offer.startAt))],
    { id: user.id, role: "user", content: user.content, createdAt: user.createdAt },
    message,
    null
  );
}
