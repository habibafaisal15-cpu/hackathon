const fs = require("fs");
const path = require("path");

function databaseUrl() {
  const envPath = path.join(__dirname, "..", ".env");
  const text = fs.readFileSync(envPath, "utf8");
  const line = text.split(/\r?\n/).find((item) => item.startsWith("DATABASE_URL="));
  if (!line) throw new Error("Add DATABASE_URL to .env before running tests.");
  const value = line.slice("DATABASE_URL=".length).trim().replace(/^"|"$/g, "");
  const url = new URL(value);
  url.searchParams.set("schema", "hackathon_test");
  if (!url.searchParams.has("sslmode")) url.searchParams.set("sslmode", "require");
  return url.toString();
}

process.env.DATABASE_URL = databaseUrl();
process.env.JWT_SECRET = "test-jwt-secret";
process.env.CLINIC_TODAY = "2026-12-15";
process.env.CLINIC_NOW_TIME = "09:00";
process.env.CLINIC_TIMEZONE = "Asia/Karachi";
process.env.STATUS_HOLD_MS = "0";
process.env.GEMINI_API_KEY = "";
process.env.OPENROUTER_API_KEY = "";
process.env.BACKUP_API_KEY = "";
process.env.PORT = "0";
