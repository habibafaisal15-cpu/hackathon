import type { Request, Response } from "express";
import type { Express } from "express";
import { z } from "zod";
import { dayList, describeSchedule, dropClosedSlotsOutsideHours, hoursLabel, keptVisitsOutsideHours, lastSlotLabel, listClosedSlots, listOpenSlots, loadDoctors, parseScheduleUpdate, replaceSchedule, setTimeOff } from "./availability";
import { passwordsMatch, publicUser, readSession, requireRole, requireUser, signToken, type SessionUser } from "./auth";
import { getClinicNow, getZone, toClinicIso } from "./config";
import { db } from "./db";
import { formatBanner, hm } from "./format";
import { chooseOfferedSlot, confirmFromPatient, declineFromPatient, handleUserMessage } from "./orchestrator";
import { resetDemoData } from "./seedData";
import { bookWalkIn, currentPending, getState, listAppointments, listMessages } from "./service";

const DAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const loginBody = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1).max(200),
});

const messageBody = z.object({
  message: z.string().trim().min(1).max(2000),
});

const pendingBody = z.object({
  pendingActionId: z.string().min(1).optional(),
});

const chooseBody = z.object({
  startAt: z.string().min(8),
});

function wrap(fn: (req: Request, res: Response) => Promise<unknown>) {
  return (req: Request, res: Response, next: (error?: unknown) => void) => {
    Promise.resolve(fn(req, res)).catch(next);
  };
}

async function clinicPayload() {
  const now = getClinicNow();
  const doctors = await loadDoctors();
  return {
    name: "ShifaCare Family Clinic",
    city: "Islamabad",
    banner: formatBanner(),
    clinicDate: now.toISODate(),
    clinicNow: toClinicIso(now),
    timezone: getZone(),
    slotMinutes: 30,
    closedDays: ["Saturday", "Sunday"],
    doctors: doctors.map((doctor) => ({
      id: doctor.id,
      name: doctor.name,
      speciality: doctor.speciality,
      workingDays: dayList(doctor),
      hours: hoursLabel(doctor),
      lastSlot: lastSlotLabel(doctor),
      schedule: doctor.schedules.map((row) => ({
        dayOfWeek: row.dayOfWeek,
        day: DAY[row.dayOfWeek] ?? "",
        start: hm(row.startMin),
        end: hm(row.endMin),
      })),
    })),
  };
}

function wantsJson(req: Request): boolean {
  const accept = req.get("accept") ?? "";
  return accept.includes("application/json") && !accept.includes("text/event-stream");
}

async function doctorForSession(res: Response) {
  const user = readSession(res);
  const doctors = await loadDoctors();
  return doctors.find((doctor) => doctor.id === user.doctorId) ?? null;
}

async function availabilityPayload(doctor: NonNullable<Awaited<ReturnType<typeof doctorForSession>>>) {
  const [free, closed] = await Promise.all([listOpenSlots(doctor), listClosedSlots(doctor)]);
  return {
    doctorName: doctor.name,
    speciality: doctor.speciality,
    days: describeSchedule(doctor),
    free,
    closed,
  };
}

export function registerRoutes(app: Express) {
  app.get("/api/health", wrap(async (_req, res) => {
    const now = getClinicNow();
    res.json({
      ok: true,
      service: "ShifaCare Family Clinic",
      banner: formatBanner(),
      clinicDate: now.toISODate(),
      timezone: getZone(),
    });
  }));

  app.get("/api/clinic", wrap(async (_req, res) => {
    res.json(await clinicPayload());
  }));

  app.post("/api/auth/login", wrap(async (req, res) => {
    const parsed = loginBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter the demo email and password.", code: "BAD_REQUEST" });
      return;
    }
    const email = parsed.data.email.toLowerCase();
    const user = await db().user.findUnique({ where: { email } });
    const matches = await passwordsMatch(parsed.data.password, user?.passwordHash ?? null);
    if (!user || !matches) {
      res.status(401).json({ error: "Invalid email or password.", code: "INVALID_LOGIN" });
      return;
    }
    const session: SessionUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      patientId: user.patientId,
      doctorId: user.doctorId,
    };
    const token = signToken(user.id);
    res.cookie("token", token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.json({ token, user: publicUser(session) });
  }));

  app.post("/api/auth/logout", (_req, res) => {
    res.clearCookie("token");
    res.json({ ok: true });
  });

  app.get("/api/me", requireUser, wrap(async (_req, res) => {
    res.json({ user: publicUser(readSession(res)) });
  }));

  app.get("/api/appointments/mine", requireUser, requireRole("PATIENT"), wrap(async (_req, res) => {
    const user = readSession(res);
    const appointments = await listAppointments({ patientId: user.patientId ?? "", status: "BOOKED" });
    res.json({ appointments });
  }));

  app.get("/api/chat", requireUser, requireRole("PATIENT"), wrap(async (_req, res) => {
    const user = readSession(res);
    const patientId = user.patientId ?? "";
    const [messages, pending, state] = await Promise.all([
      listMessages(patientId),
      currentPending(patientId),
      getState(patientId),
    ]);
    res.json({ messages, pending, offers: state.offers });
  }));

  app.post("/api/chat", requireUser, requireRole("PATIENT"), wrap(async (req, res) => {
    const parsed = messageBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Type a message.", code: "BAD_REQUEST" });
      return;
    }
    const user = readSession(res);
    const patientId = user.patientId ?? "";
    if (wantsJson(req)) {
      const result = await handleUserMessage({ patientId, text: parsed.data.message });
      res.json(result);
      return;
    }

    res.status(200);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders();
    if (res.socket) res.socket.setNoDelay(true);
    res.write(`:${" ".repeat(2048)}\n\n`);
    try {
      const result = await handleUserMessage({
        patientId,
        text: parsed.data.message,
        onStatus: (message) => {
          res.write(`data: ${JSON.stringify({ type: "status", message })}\n\n`);
        },
      });
      res.write(`data: ${JSON.stringify({ type: "result", ...result })}\n\n`);
      res.end();
    } catch {
      const message = "Something went wrong. Your appointments were not changed.";
      res.write(`data: ${JSON.stringify({ type: "result", error: { code: "INTERNAL", message } })}\n\n`);
      res.end();
    }
  }));

  app.post("/api/chat/confirm", requireUser, requireRole("PATIENT"), wrap(async (req, res) => {
    const parsed = pendingBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Missing confirmation.", code: "BAD_REQUEST" });
      return;
    }
    const user = readSession(res);
    res.json(await confirmFromPatient(user.patientId ?? "", parsed.data.pendingActionId));
  }));

  app.post("/api/chat/decline", requireUser, requireRole("PATIENT"), wrap(async (req, res) => {
    const parsed = pendingBody.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: "Missing confirmation.", code: "BAD_REQUEST" });
      return;
    }
    const user = readSession(res);
    res.json(await declineFromPatient(user.patientId ?? "", parsed.data.pendingActionId));
  }));

  app.post("/api/chat/choose", requireUser, requireRole("PATIENT"), wrap(async (req, res) => {
    const parsed = chooseBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose one of the offered times.", code: "BAD_REQUEST" });
      return;
    }
    const user = readSession(res);
    res.json(await chooseOfferedSlot(user.patientId ?? "", parsed.data.startAt));
  }));

  app.get("/api/reception/appointments", requireUser, requireRole("RECEPTION"), wrap(async (req, res) => {
    const date = typeof req.query.date === "string" ? req.query.date : undefined;
    const doctorId = typeof req.query.doctorId === "string" ? req.query.doctorId : undefined;
    const status = typeof req.query.status === "string" ? req.query.status : "BOOKED";
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      res.status(400).json({ error: "Use a date like 2026-12-18.", code: "BAD_REQUEST" });
      return;
    }
    const appointments = await listAppointments({ date, doctorId, status });
    res.json({ appointments });
  }));

  app.get("/api/reception/slots", requireUser, requireRole("RECEPTION"), wrap(async (req, res) => {
    const doctorId = typeof req.query.doctorId === "string" ? req.query.doctorId : "";
    if (!doctorId) {
      res.status(400).json({ error: "Choose a doctor first.", code: "BAD_REQUEST" });
      return;
    }
    const doctor = (await loadDoctors()).find((item) => item.id === doctorId);
    if (!doctor) {
      res.status(400).json({ error: "Choose a doctor from the clinic list.", code: "BAD_REQUEST" });
      return;
    }
    res.json({
      doctorId: doctor.id,
      doctorName: doctor.name,
      speciality: doctor.speciality,
      free: await listOpenSlots(doctor),
    });
  }));

  app.post("/api/reception/walk-in", requireUser, requireRole("RECEPTION"), wrap(async (req, res) => {
    const parsed = z.object({
      name: z.string(),
      phone: z.string(),
      doctorId: z.string().min(1),
      startAt: z.string().min(8),
      forChild: z.boolean().optional(),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Enter the patient's name, phone, doctor, and a free time.", code: "BAD_REQUEST" });
      return;
    }
    const result = await bookWalkIn({
      name: parsed.data.name,
      phone: parsed.data.phone,
      doctorId: parsed.data.doctorId,
      startAt: parsed.data.startAt,
      forChild: parsed.data.forChild ?? false,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.message, code: result.code, offers: result.offers });
      return;
    }
    res.json(result);
  }));

  app.post("/api/reception/reset", requireUser, requireRole("RECEPTION"), wrap(async (_req, res) => {
    await resetDemoData();
    const appointments = await listAppointments({ status: "BOOKED" });
    res.json({ ok: true, message: "Demo data reset.", appointments });
  }));

  app.get("/api/doctor/appointments", requireUser, requireRole("DOCTOR"), wrap(async (_req, res) => {
    const user = readSession(res);
    const appointments = await listAppointments({ doctorId: user.doctorId ?? "", status: "BOOKED" });
    res.json({ appointments });
  }));

  app.get("/api/doctor/availability", requireUser, requireRole("DOCTOR"), wrap(async (_req, res) => {
    const doctor = await doctorForSession(res);
    if (!doctor) {
      res.status(403).json({ error: "This login is not linked to a doctor.", code: "FORBIDDEN" });
      return;
    }
    res.json(await availabilityPayload(doctor));
  }));

  app.put("/api/doctor/availability", requireUser, requireRole("DOCTOR"), wrap(async (req, res) => {
    const doctor = await doctorForSession(res);
    if (!doctor) {
      res.status(403).json({ error: "This login is not linked to a doctor.", code: "FORBIDDEN" });
      return;
    }
    const parsed = z.object({
      days: z.array(z.object({
        dayOfWeek: z.number().int(),
        start: z.string(),
        end: z.string(),
      })),
    }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Send the working days with a start and end time.", code: "BAD_REQUEST" });
      return;
    }
    const schedule = parseScheduleUpdate(parsed.data.days);
    if (!schedule.ok) {
      res.status(400).json({ error: schedule.message, code: "BAD_REQUEST" });
      return;
    }
    await replaceSchedule(doctor.id, schedule.days);
    const fresh = (await loadDoctors()).find((item) => item.id === doctor.id);
    if (!fresh) {
      res.status(500).json({ error: "The schedule could not be saved.", code: "SERVER" });
      return;
    }
    await dropClosedSlotsOutsideHours(fresh);
    const kept = await keptVisitsOutsideHours(fresh);
    const message = kept.length
      ? `Availability saved. These visits stay booked: ${kept.join("; ")}.`
      : "Availability saved.";
    res.json({ ...(await availabilityPayload(fresh)), kept, message });
  }));

  app.post("/api/doctor/time-off", requireUser, requireRole("DOCTOR"), wrap(async (req, res) => {
    const doctor = await doctorForSession(res);
    if (!doctor) {
      res.status(403).json({ error: "This login is not linked to a doctor.", code: "FORBIDDEN" });
      return;
    }
    const parsed = z.object({ startAt: z.string().min(8), closed: z.boolean() }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Choose a slot and say whether it is closed.", code: "BAD_REQUEST" });
      return;
    }
    const result = await setTimeOff(doctor, parsed.data.startAt, parsed.data.closed);
    if (!result.ok) {
      res.status(400).json({ error: result.message, code: "BAD_REQUEST" });
      return;
    }
    const fresh = (await loadDoctors()).find((item) => item.id === doctor.id) ?? doctor;
    res.json({
      ...(await availabilityPayload(fresh)),
      message: parsed.data.closed ? "That time is now closed." : "That time is free again.",
    });
  }));
}
