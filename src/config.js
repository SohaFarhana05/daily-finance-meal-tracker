const path = require("path");
const crypto = require("crypto");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "..", "public");

const APP_EMAIL = (process.env.APP_EMAIL || "admin@example.com").trim().toLowerCase();
const APP_PASSWORD = process.env.APP_PASSWORD || "1234";
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash("sha256").update(`${APP_EMAIL}:${APP_PASSWORD}:maid-tracker-session`).digest("hex");

const COOKIE_NAME = "maid_session";
const IS_PROD = process.env.NODE_ENV === "production";

module.exports = {
  PORT,
  DATA_DIR,
  DB_FILE,
  PUBLIC_DIR,
  APP_EMAIL,
  APP_PASSWORD,
  SESSION_SECRET,
  COOKIE_NAME,
  IS_PROD
};
