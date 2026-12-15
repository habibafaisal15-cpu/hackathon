import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

export function db(): PrismaClient {
  if (!globalForPrisma.prisma) {
    globalForPrisma.prisma = new PrismaClient();
  }
  return globalForPrisma.prisma;
}

export async function ensureDb(): Promise<void> {
  const client = db();
  await client.$queryRawUnsafe("PRAGMA foreign_keys = ON");
  await client.$queryRawUnsafe("PRAGMA journal_mode = WAL");
  await client.$queryRawUnsafe("PRAGMA busy_timeout = 5000");
  await client.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS appointment_booked_doctor_start
     ON "Appointment"("doctorId", "startAt")
     WHERE "status" = 'BOOKED'`
  );
}
