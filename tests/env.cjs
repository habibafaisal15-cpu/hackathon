const path = require("path");

const dbFile = path.join(__dirname, "..", "prisma", "test.db").replace(/\\/g, "/");
process.env.DATABASE_URL = "file:" + dbFile;
process.env.JWT_SECRET = "test-jwt-secret";
process.env.CLINIC_TODAY = "2026-12-15";
process.env.CLINIC_NOW_TIME = "09:00";
process.env.CLINIC_TIMEZONE = "Asia/Karachi";
process.env.STATUS_HOLD_MS = "0";
process.env.GEMINI_API_KEY = "";
process.env.OPENROUTER_API_KEY = "";
process.env.BACKUP_API_KEY = "";
process.env.PORT = "0";
