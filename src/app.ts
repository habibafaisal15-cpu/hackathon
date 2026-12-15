import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import { registerRoutes } from "./routes";

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "BAD_REQUEST"
  ) {
    super(message);
  }
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(cors({ origin: true, credentials: true }));
  app.use(cookieParser());
  app.use(express.json({ limit: "32kb" }));
  app.get("/", (_req, res) => {
    res.json({
      service: "ShifaCare Family Clinic API",
      health: "/api/health",
      clinic: "/api/clinic",
    });
  });
  registerRoutes(app);
  app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) return;
    if (error instanceof HttpError) {
      res.status(error.status).json({ error: error.message, code: error.code });
      return;
    }
    res.status(500).json({ error: "Something went wrong.", code: "INTERNAL" });
  });
  return app;
}
