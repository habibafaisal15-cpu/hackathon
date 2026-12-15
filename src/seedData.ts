import bcrypt from "bcryptjs";
import { DateTime } from "luxon";
import { getZone, stamp, toClinicIso } from "./config";
import { db, ensureDb } from "./db";

const DEMO_PASSWORD = "Demo123!";

const DOCTORS = [
  {
    name: "Dr. Nadia Rehman",
    speciality: "General Physician",
    email: "nadia@shifacare.example",
    days: [1, 2, 3, 4, 5],
    startMin: 10 * 60,
    endMin: 13 * 60,
  },
  {
    name: "Dr. Kashif Mir",
    speciality: "Dentist",
    email: "kashif@shifacare.example",
    days: [1, 3, 5],
    startMin: 15 * 60,
    endMin: 18 * 60,
  },
  {
    name: "Dr. Amna Farooq",
    speciality: "Paediatrician",
    email: "amna@shifacare.example",
    days: [2, 4],
    startMin: 11 * 60,
    endMin: 14 * 60,
  },
] as const;

const PATIENTS = ["Bilal Hassan", "Usama Tariq", "Rabia Anwar", "Hira Siddiqui"] as const;

/** Fixed challenge fixtures. These dates are not derived from CLINIC_TODAY. */
const FIXTURES = [
  { patient: "Bilal Hassan", doctor: "Dr. Nadia Rehman", date: "2026-12-17", time: "11:00", forChild: false },
  { patient: "Usama Tariq", doctor: "Dr. Kashif Mir", date: "2026-12-16", time: "16:00", forChild: false },
  { patient: "Rabia Anwar", doctor: "Dr. Amna Farooq", date: "2026-12-17", time: "11:00", forChild: true },
] as const;

function fixtureIso(date: string, time: string): string {
  return toClinicIso(DateTime.fromISO(`${date}T${time}:00`, { zone: getZone() }));
}

async function upsertPatient(name: string) {
  const existing = await db().patient.findFirst({ where: { name } });
  if (existing) return existing;
  return db().patient.create({ data: { name } });
}

export async function ensurePeople() {
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 8);
  const doctorIds = new Map<string, string>();

  for (const doctor of DOCTORS) {
    const row = await db().doctor.upsert({
      where: { email: doctor.email },
      create: { name: doctor.name, speciality: doctor.speciality, email: doctor.email },
      update: { name: doctor.name, speciality: doctor.speciality },
    });
    doctorIds.set(doctor.name, row.id);
    const scheduleCount = await db().schedule.count({ where: { doctorId: row.id } });
    if (scheduleCount === 0) await writeDefaultSchedule(row.id, doctor);
  }

  const patientIds = new Map<string, string>();
  for (const name of PATIENTS) {
    const row = await upsertPatient(name);
    patientIds.set(name, row.id);
  }

  const accounts: { email: string; name: string; role: string; patientId?: string; doctorId?: string }[] = [
    { email: "reception@shifacare.example", name: "Reception", role: "RECEPTION" },
    ...PATIENTS.map((name) => ({
      email: `${name.split(" ")[0].toLowerCase()}@shifacare.example`,
      name,
      role: "PATIENT",
      patientId: patientIds.get(name),
    })),
    ...DOCTORS.map((doctor) => ({
      email: doctor.email,
      name: doctor.name,
      role: "DOCTOR",
      doctorId: doctorIds.get(doctor.name),
    })),
  ];

  for (const account of accounts) {
    await db().user.upsert({
      where: { email: account.email },
      create: {
        email: account.email,
        name: account.name,
        role: account.role,
        passwordHash,
        patientId: account.patientId ?? null,
        doctorId: account.doctorId ?? null,
      },
      update: {
        name: account.name,
        role: account.role,
        passwordHash,
        patientId: account.patientId ?? null,
        doctorId: account.doctorId ?? null,
      },
    });
  }
}

export async function createFixtures() {
  const now = stamp();
  for (const fixture of FIXTURES) {
    const patient = await db().patient.findFirst({ where: { name: fixture.patient } });
    const doctor = await db().doctor.findFirst({ where: { name: fixture.doctor } });
    if (!patient || !doctor) throw new Error(`Missing seed person for ${fixture.patient} / ${fixture.doctor}`);
    await db().appointment.create({
      data: {
        patientId: patient.id,
        doctorId: doctor.id,
        startAt: fixtureIso(fixture.date, fixture.time),
        status: "BOOKED",
        forChild: fixture.forChild,
        createdAt: now,
        updatedAt: now,
      },
    });
  }
}

async function writeDefaultSchedule(
  doctorId: string,
  doctor: { days: readonly number[]; startMin: number; endMin: number }
) {
  await db().schedule.deleteMany({ where: { doctorId } });
  await db().schedule.createMany({
    data: doctor.days.map((dayOfWeek) => ({
      doctorId,
      dayOfWeek,
      startMin: doctor.startMin,
      endMin: doctor.endMin,
    })),
  });
}

export async function resetDemoData() {
  await db().$transaction([
    db().changeLog.deleteMany(),
    db().chatMessage.deleteMany(),
    db().pendingAction.deleteMany(),
    db().conversationState.deleteMany(),
    db().appointment.deleteMany(),
    db().timeOff.deleteMany(),
  ]);
  const doctors = await db().doctor.findMany();
  for (const row of doctors) {
    const template = DOCTORS.find((doctor) => doctor.email === row.email);
    if (template) await writeDefaultSchedule(row.id, template);
  }
  await createFixtures();
  await removeWalkInPatients();
}

async function removeWalkInPatients() {
  const linked = await db().user.findMany({
    where: { patientId: { not: null } },
    select: { patientId: true },
  });
  const linkedIds = new Set(linked.map((row) => row.patientId).filter((id): id is string => Boolean(id)));
  const keep = new Set<string>(PATIENTS);
  const patients = await db().patient.findMany({ include: { appointments: true } });
  const extraIds = patients
    .filter((patient) => !keep.has(patient.name) && !linkedIds.has(patient.id) && patient.appointments.length === 0)
    .map((patient) => patient.id);
  if (extraIds.length) await db().patient.deleteMany({ where: { id: { in: extraIds } } });
}

export async function ensureBaseline(options?: { resetAppointments?: boolean }) {
  await ensureDb();
  await ensurePeople();
  if (options?.resetAppointments) {
    await resetDemoData();
    return;
  }
  const count = await db().appointment.count();
  if (count === 0) await createFixtures();
}
