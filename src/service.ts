import { Prisma } from "@prisma/client";
import { assessSlot, loadDoctors, type DoctorRecord } from "./availability";
import { bookedSuccess, cancelledSuccess, movedSuccess, rescheduleHistory } from "./copy";
import { stamp } from "./config";
import { db } from "./db";
import { formatFull, formatList, formatShort, formatTime, parseClinicIso, patientLabel, toClinicIso } from "./format";
import type { AppointmentDTO, Draft, HistoryDTO, Offer, PendingDTO } from "./types";

function isUniqueError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

type AppointmentRow = Prisma.AppointmentGetPayload<{ include: { doctor: true; patient: true } }>;

function mapHistory(row: {
  id: string;
  action: string;
  summary: string;
  oldStart: string | null;
  newStart: string | null;
  createdAt: string;
}): HistoryDTO {
  return {
    id: row.id,
    action: row.action,
    summary: row.summary,
    oldStart: row.oldStart,
    newStart: row.newStart,
    createdAt: row.createdAt,
  };
}

export function mapAppointment(row: AppointmentRow, history: HistoryDTO[]): AppointmentDTO {
  const start = parseClinicIso(row.startAt);
  return {
    id: row.id,
    status: row.status,
    reason: row.reason,
    forChild: row.forChild,
    patientId: row.patientId,
    patientName: row.patient.name,
    patientLabel: patientLabel(row.patient.name, row.forChild),
    phone: row.patient.phone,
    walkIn: row.walkIn,
    doctorId: row.doctorId,
    doctorName: row.doctor.name,
    speciality: row.doctor.speciality,
    startAt: toClinicIso(start),
    timeLabel: formatTime(start),
    shortLabel: formatShort(start),
    listLabel: formatList(start),
    fullLabel: formatFull(start),
    history,
  };
}

export async function listAppointments(filter: {
  patientId?: string;
  doctorId?: string;
  date?: string;
  status?: string;
}): Promise<AppointmentDTO[]> {
  const where: Prisma.AppointmentWhereInput = {};
  if (filter.patientId) where.patientId = filter.patientId;
  if (filter.doctorId) where.doctorId = filter.doctorId;
  if (filter.date) where.startAt = { startsWith: filter.date };
  if (!filter.status || filter.status === "BOOKED") where.status = "BOOKED";
  else if (filter.status !== "ALL") where.status = filter.status;

  const rows = await db().appointment.findMany({
    where,
    include: { doctor: true, patient: true },
    orderBy: { startAt: "asc" },
  });
  const ids = rows.map((row) => row.id);
  const changes = ids.length
    ? await db().changeLog.findMany({ where: { appointmentId: { in: ids } }, orderBy: { createdAt: "asc" } })
    : [];
  const grouped = new Map<string, HistoryDTO[]>();
  for (const change of changes) {
    const list = grouped.get(change.appointmentId) ?? [];
    list.push(mapHistory(change));
    grouped.set(change.appointmentId, list);
  }
  return rows.map((row) => mapAppointment(row, grouped.get(row.id) ?? []));
}

export async function saveUserMessage(patientId: string, content: string) {
  return db().chatMessage.create({
    data: { patientId, role: "user", content, createdAt: stamp() },
  });
}

export async function saveAssistantMessage(patientId: string, content: string) {
  return db().chatMessage.create({
    data: { patientId, role: "assistant", content, createdAt: stamp() },
  });
}

export async function listMessages(patientId: string) {
  const rows = await db().chatMessage.findMany({
    where: { patientId },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    createdAt: row.createdAt,
  }));
}

export function parseOffers(raw: string | null | undefined): Offer[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw) as Offer[];
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

export function parseDraft(raw: string | null | undefined): Draft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Draft;
    if (!value || (value.action !== "BOOK" && value.action !== "RESCHEDULE" && value.action !== "CANCEL")) return null;
    return value;
  } catch {
    return null;
  }
}

export async function getState(patientId: string) {
  const row = await db().conversationState.findUnique({ where: { patientId } });
  return {
    pendingActionId: row?.pendingActionId ?? null,
    offers: parseOffers(row?.offersJson),
    draft: parseDraft(row?.draftJson),
  };
}

export async function saveConversation(
  patientId: string,
  input: { pendingActionId: string | null; offers: Offer[]; draft: Draft | null }
) {
  const data = {
    pendingActionId: input.pendingActionId,
    offersJson: JSON.stringify(input.offers),
    draftJson: input.draft ? JSON.stringify(input.draft) : null,
  };
  await db().conversationState.upsert({
    where: { patientId },
    create: { patientId, ...data },
    update: data,
  });
}

async function doctorName(doctorId: string): Promise<string> {
  const doctor = await db().doctor.findUnique({ where: { id: doctorId } });
  return doctor?.name ?? "the doctor";
}

export async function currentPending(patientId: string): Promise<PendingDTO | null> {
  const state = await getState(patientId);
  if (!state.pendingActionId) return null;
  const row = await db().pendingAction.findFirst({
    where: { id: state.pendingActionId, patientId },
  });
  if (!row) return null;
  const start = row.startAt ? parseClinicIso(row.startAt) : null;
  return {
    id: row.id,
    type: row.type as PendingDTO["type"],
    summary: row.summary,
    doctorId: row.doctorId,
    doctorName: await doctorName(row.doctorId),
    startAt: row.startAt,
    appointmentId: row.appointmentId,
    fullLabel: start ? formatFull(start) : null,
  };
}

export async function createPending(input: {
  patientId: string;
  type: "BOOK" | "RESCHEDULE" | "CANCEL";
  appointmentId: string | null;
  doctorId: string;
  startAt: string | null;
  forChild: boolean;
  summary: string;
  draft: Draft;
}): Promise<PendingDTO | null> {
  await db().pendingAction.deleteMany({ where: { patientId: input.patientId } });
  const row = await db().pendingAction.create({
    data: {
      patientId: input.patientId,
      type: input.type,
      appointmentId: input.appointmentId,
      doctorId: input.doctorId,
      startAt: input.startAt,
      forChild: input.forChild,
      summary: input.summary,
      createdAt: stamp(),
    },
  });
  await saveConversation(input.patientId, {
    pendingActionId: row.id,
    offers: [],
    draft: input.draft,
  });
  return currentPending(input.patientId);
}

export async function storeOffers(patientId: string, offers: Offer[], draft: Draft | null) {
  await db().pendingAction.deleteMany({ where: { patientId } });
  await saveConversation(patientId, { pendingActionId: null, offers, draft });
}

export async function mentionsAnotherPatient(patientId: string, text: string): Promise<boolean> {
  const patients = await db().patient.findMany();
  const me = patients.find((patient) => patient.id === patientId);
  const own = new Set((me?.name ?? "").toLowerCase().split(/\s+/));
  for (const patient of patients) {
    if (patient.id === patientId) continue;
    for (const part of patient.name.split(/\s+/)) {
      if (part.length < 4) continue;
      if (own.has(part.toLowerCase())) continue;
      if (new RegExp(`\\b${part}\\b`, "i").test(text)) return true;
    }
  }
  return false;
}

async function clearPending(patientId: string) {
  await db().pendingAction.deleteMany({ where: { patientId } });
  await saveConversation(patientId, { pendingActionId: null, offers: [], draft: null });
}

export async function declinePending(patientId: string, pendingId?: string | null): Promise<string> {
  const state = await getState(patientId);
  const id = pendingId || state.pendingActionId;
  if (!id) return "There was nothing to cancel. No changes were made.";
  const pending = await db().pendingAction.findFirst({ where: { id, patientId } });
  if (!pending) return "This confirmation is no longer active. No changes were made.";

  let message = "No changes were made.";
  if (pending.type === "BOOK") message = "No appointment was booked.";
  if (pending.type === "CANCEL") message = "Your appointment was not cancelled.";
  if (pending.type === "RESCHEDULE" && pending.appointmentId) {
    const existing = await db().appointment.findFirst({
      where: { id: pending.appointmentId, patientId, status: "BOOKED" },
    });
    if (existing) {
      message = `No changes were made. Your appointment is still on ${formatFull(parseClinicIso(existing.startAt))}.`;
    }
  }
  await clearPending(patientId);
  return message;
}

async function rememberTaken(patientId: string, doctor: DoctorRecord, startIso: string, draft: Draft) {
  const assessment = await assessSlot(doctor, parseClinicIso(startIso), {
    patientId,
    ignoreAppointmentId: draft.action === "RESCHEDULE" ? draft.appointmentId : null,
  });
  if (!assessment.ok) {
    await storeOffers(patientId, assessment.offers, draft);
    return assessment.message;
  }
  await clearPending(patientId);
  return "That slot was just booked by someone else. Nothing was changed.";
}

export async function confirmPending(patientId: string, pendingId?: string | null): Promise<{ ok: boolean; message: string }> {
  const state = await getState(patientId);
  const id = pendingId || state.pendingActionId;
  if (!id) return { ok: false, message: "There is nothing waiting for confirmation. Nothing was changed." };
  const pending = await db().pendingAction.findFirst({ where: { id, patientId } });
  if (!pending) return { ok: false, message: "This confirmation is no longer active. Nothing was changed." };

  const doctors = await loadDoctors();
  const doctor = doctors.find((item) => item.id === pending.doctorId);
  if (!doctor) {
    await clearPending(patientId);
    return { ok: false, message: "That doctor is no longer available. Nothing was changed." };
  }

  const draft: Draft = {
    action: pending.type as Draft["action"],
    appointmentId: pending.appointmentId,
    forChild: pending.forChild,
  };

  if (pending.type === "CANCEL") {
    const existing = await db().appointment.findFirst({
      where: { id: pending.appointmentId ?? "", patientId, status: "BOOKED" },
    });
    if (!existing) {
      await clearPending(patientId);
      return { ok: false, message: "That appointment is no longer active. Nothing was changed." };
    }
    await db().$transaction(async (tx) => {
      await tx.appointment.update({
        where: { id: existing.id },
        data: { status: "CANCELLED", updatedAt: stamp() },
      });
      await tx.changeLog.create({
        data: {
          appointmentId: existing.id,
          action: "CANCELLED",
          oldStart: existing.startAt,
          newStart: null,
          summary: "Cancelled by patient",
          createdAt: stamp(),
        },
      });
      await tx.pendingAction.deleteMany({ where: { patientId } });
      await tx.conversationState.upsert({
        where: { patientId },
        create: { patientId, pendingActionId: null, offersJson: "[]", draftJson: null },
        update: { pendingActionId: null, offersJson: "[]", draftJson: null },
      });
    });
    return { ok: true, message: cancelledSuccess(doctor.name, parseClinicIso(existing.startAt)) };
  }

  if (!pending.startAt) {
    await clearPending(patientId);
    return { ok: false, message: "This confirmation is incomplete. Nothing was changed." };
  }

  const start = parseClinicIso(pending.startAt);
  const assessment = await assessSlot(doctor, start, {
    patientId,
    ignoreAppointmentId: pending.type === "RESCHEDULE" ? pending.appointmentId : null,
  });
  if (!assessment.ok) {
    await storeOffers(patientId, assessment.offers, draft);
    return { ok: false, message: assessment.message };
  }

  try {
    if (pending.type === "BOOK") {
      await db().$transaction(async (tx) => {
        const created = await tx.appointment.create({
          data: {
            doctorId: pending.doctorId,
            patientId,
            startAt: pending.startAt!,
            status: "BOOKED",
            forChild: pending.forChild,
            createdAt: stamp(),
            updatedAt: stamp(),
          },
        });
        await tx.changeLog.create({
          data: {
            appointmentId: created.id,
            action: "BOOKED",
            newStart: pending.startAt,
            summary: "Booked by patient",
            createdAt: stamp(),
          },
        });
        await tx.pendingAction.deleteMany({ where: { patientId } });
        await tx.conversationState.upsert({
          where: { patientId },
          create: { patientId, pendingActionId: null, offersJson: "[]", draftJson: null },
          update: { pendingActionId: null, offersJson: "[]", draftJson: null },
        });
      });
      return { ok: true, message: bookedSuccess(doctor.name, start) };
    }

    await db().$transaction(async (tx) => {
      const existing = await tx.appointment.findFirst({
        where: { id: pending.appointmentId ?? "", patientId, status: "BOOKED" },
      });
      if (!existing) throw new Error("MISSING_APPOINTMENT");
      await tx.appointment.update({
        where: { id: existing.id },
        data: { startAt: pending.startAt!, doctorId: pending.doctorId, updatedAt: stamp() },
      });
      await tx.changeLog.create({
        data: {
          appointmentId: existing.id,
          action: "RESCHEDULED",
          oldStart: existing.startAt,
          newStart: pending.startAt,
          summary: rescheduleHistory(parseClinicIso(existing.startAt)),
          createdAt: stamp(),
        },
      });
      await tx.pendingAction.deleteMany({ where: { patientId } });
      await tx.conversationState.upsert({
        where: { patientId },
        create: { patientId, pendingActionId: null, offersJson: "[]", draftJson: null },
        update: { pendingActionId: null, offersJson: "[]", draftJson: null },
      });
    });
    return { ok: true, message: movedSuccess(doctor.name, start) };
  } catch (error) {
    if (error instanceof Error && error.message === "MISSING_APPOINTMENT") {
      await clearPending(patientId);
      return { ok: false, message: "That appointment is no longer active. Nothing was changed." };
    }
    if (isUniqueError(error)) {
      return { ok: false, message: await rememberTaken(patientId, doctor, pending.startAt, draft) };
    }
    throw error;
  }
}

export async function findDoctor(doctors: DoctorRecord[], doctorId: string): Promise<DoctorRecord | undefined> {
  return doctors.find((doctor) => doctor.id === doctorId);
}

export function cleanWalkInName(raw: string): { ok: true; name: string } | { ok: false; message: string } {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 60) return { ok: false, message: "Enter the patient's full name." };
  if (!/^[\p{L}][\p{L} .'-]*$/u.test(name)) {
    return { ok: false, message: "Use the patient's name only, without numbers or symbols." };
  }
  return { ok: true, name };
}

export function cleanWalkInPhone(raw: string): { ok: true; phone: string } | { ok: false; message: string } {
  const phone = raw.trim().replace(/[\s()-]/g, "");
  if (!/^\+?\d{7,15}$/.test(phone)) {
    return { ok: false, message: "Enter a phone number, for example 03001234567." };
  }
  return { ok: true, phone };
}

export async function bookWalkIn(input: {
  name: string;
  phone: string;
  doctorId: string;
  startAt: string;
  forChild: boolean;
}): Promise<
  | {
      ok: true;
      message: string;
      patientCreated: boolean;
      patient: { id: string; name: string; phone: string };
      appointment: AppointmentDTO;
      appointments: AppointmentDTO[];
    }
  | { ok: false; message: string; offers: Offer[]; code: string }
> {
  const cleaned = cleanWalkInName(input.name);
  if (!cleaned.ok) return { ok: false, message: cleaned.message, offers: [], code: "BAD_REQUEST" };
  const phone = cleanWalkInPhone(input.phone);
  if (!phone.ok) return { ok: false, message: phone.message, offers: [], code: "BAD_REQUEST" };

  const doctors = await loadDoctors();
  const doctor = doctors.find((item) => item.id === input.doctorId);
  if (!doctor) return { ok: false, message: "Choose a doctor from the clinic list.", offers: [], code: "BAD_REQUEST" };

  let start;
  try {
    start = parseClinicIso(input.startAt);
  } catch {
    return { ok: false, message: "Choose a time from the free list.", offers: [], code: "BAD_REQUEST" };
  }

  const existing = await db().patient.findFirst({
    where: { name: { equals: cleaned.name, mode: "insensitive" } },
  });
  const assessment = await assessSlot(doctor, start, { patientId: existing?.id ?? "walk-in-new" });
  if (!assessment.ok) {
    const message = assessment.code === "ALREADY_YOURS"
      ? `${existing?.name ?? cleaned.name} already has that appointment. Nothing was changed.`
      : assessment.message;
    return { ok: false, message, offers: assessment.offers, code: assessment.code };
  }

  const patientCreated = !existing;
  const patient = existing
    ? await db().patient.update({ where: { id: existing.id }, data: { phone: phone.phone } })
    : await db().patient.create({ data: { name: cleaned.name, phone: phone.phone } });
  let createdId = "";
  try {
    const created = await db().$transaction(async (tx) => {
      const row = await tx.appointment.create({
        data: {
          doctorId: doctor.id,
          patientId: patient.id,
          startAt: assessment.startAt,
          status: "BOOKED",
          forChild: input.forChild,
          walkIn: true,
          createdAt: stamp(),
          updatedAt: stamp(),
        },
      });
      await tx.changeLog.create({
        data: {
          appointmentId: row.id,
          action: "BOOKED",
          newStart: assessment.startAt,
          summary: "Walk-in added by reception",
          createdAt: stamp(),
        },
      });
      return row;
    });
    createdId = created.id;
  } catch (error) {
    if (!isUniqueError(error)) throw error;
    const again = await assessSlot(doctor, start, { patientId: patient.id });
    return {
      ok: false,
      message: again.ok ? "That slot was just booked by someone else. Nothing was changed." : again.message,
      offers: again.ok ? [] : again.offers,
      code: "TAKEN",
    };
  }

  const appointments = await listAppointments({ status: "BOOKED" });
  const appointment = appointments.find((item) => item.id === createdId);
  if (!appointment) {
    return { ok: false, message: "The walk-in could not be saved.", offers: [], code: "SERVER" };
  }
  return {
    ok: true,
    message: `Walk-in booked. ${appointment.patientLabel} with ${doctor.name} is on ${appointment.fullLabel}.`,
    patientCreated,
    patient: { id: patient.id, name: patient.name, phone: phone.phone },
    appointment,
    appointments,
  };
}
