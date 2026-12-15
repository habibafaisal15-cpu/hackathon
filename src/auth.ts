import bcrypt from "bcryptjs";
import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { db } from "./db";

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: string;
  patientId: string | null;
  doctorId: string | null;
};

let dummyHash: string | null = null;

function secret(): string {
  return process.env.JWT_SECRET || "dev-only-change-me";
}

export function signToken(userId: string): string {
  return jwt.sign({ sub: userId }, secret(), { expiresIn: "7d" });
}

export function userIdFromToken(token: string): string | null {
  try {
    const payload = jwt.verify(token, secret()) as { sub?: string };
    return typeof payload.sub === "string" ? payload.sub : null;
  } catch {
    return null;
  }
}

export function publicUser(user: SessionUser) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
  };
}

export async function requireUser(req: Request, res: Response, next: NextFunction) {
  try {
    const header = req.get("authorization") ?? "";
    const bearer = header.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : "";
    const cookieToken = typeof req.cookies?.token === "string" ? req.cookies.token : "";
    const token = bearer || cookieToken;
    if (!token) {
      res.status(401).json({ error: "Please log in.", code: "UNAUTHORIZED" });
      return;
    }
    const userId = userIdFromToken(token);
    if (!userId) {
      res.status(401).json({ error: "Please log in again.", code: "UNAUTHORIZED" });
      return;
    }
    const user = await db().user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(401).json({ error: "Please log in again.", code: "UNAUTHORIZED" });
      return;
    }
    res.locals.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      patientId: user.patientId,
      doctorId: user.doctorId,
    } satisfies SessionUser;
    next();
  } catch (error) {
    next(error);
  }
}

export function requireRole(role: string) {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = res.locals.user as SessionUser | undefined;
    if (!user || user.role !== role) {
      res.status(403).json({ error: "You can't open this screen with this account.", code: "FORBIDDEN" });
      return;
    }
    next();
  };
}

export async function passwordsMatch(password: string, hash: string | null): Promise<boolean> {
  if (!dummyHash) dummyHash = await bcrypt.hash("not-the-demo-password", 8);
  return bcrypt.compare(password, hash ?? dummyHash);
}

export function readSession(res: Response): SessionUser {
  return res.locals.user as SessionUser;
}
