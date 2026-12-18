const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const APP_EMAIL = (process.env.APP_EMAIL || "admin@example.com").trim().toLowerCase();
const APP_PASSWORD = process.env.APP_PASSWORD || "1234";
const SESSION_SECRET =
  process.env.SESSION_SECRET ||
  crypto.createHash("sha256").update(`${APP_EMAIL}:${APP_PASSWORD}:maid-tracker-session`).digest("hex");
const COOKIE_NAME = "maid_session";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function ensureDb() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial = {
      settings: {
        ratePerMeal: 125,
        maidName: "Cook / Maid",
        currency: "₹"
      },
      entries: {},
      payments: [],
      expenses: [],
      emis: [],
      emiPayments: [],
      emiMonthly: {}
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), "utf8");
  }
}

function readDb() {
  ensureDb();
  const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  if (!Array.isArray(db.expenses)) db.expenses = [];
  if (!Array.isArray(db.payments)) db.payments = [];
  if (!Array.isArray(db.emis)) db.emis = [];
  if (!Array.isArray(db.emiPayments)) db.emiPayments = [];
  if (!db.emiMonthly || typeof db.emiMonthly !== "object") db.emiMonthly = {};
  if (!db.entries) db.entries = {};

  if (db.emis.length === 0) {
    db.emis = [
      {
        id: "emi-1",
        name: "EMI 1 (Self-Pay)",
        emiType: "flexible",
        totalAmount: 0,
        monthlyAmount: 0,
        carriedPaid: 0,
        carriedInterest: 0
      },
      {
        id: "emi-2",
        name: "EMI 2 (Bank 1)",
        emiType: "fixed",
        totalAmount: 0,
        monthlyAmount: 0,
        carriedPaid: 0,
        carriedInterest: 0
      },
      {
        id: "emi-3",
        name: "EMI 3 (Bank 2)",
        emiType: "fixed",
        totalAmount: 0,
        monthlyAmount: 0,
        carriedPaid: 0,
        carriedInterest: 0
      }
    ];
    writeDb(db);
  }
  return db;
}

function writeDb(data) {
  ensureDb();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmpFile, DB_FILE);
}

function isValidDate(dateStr) {
  return /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

function parseCookies(req) {
  const header = req.headers.cookie || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function signToken(payload) {
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  return `${payload}.${sig}`;
}

function isAuthenticated(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (!token) return false;
  const idx = token.lastIndexOf(".");
  if (idx === -1) return false;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = crypto.createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

function safeCompare(a, b) {
  const aBuf = Buffer.from(String(a));
  const bBuf = Buffer.from(String(b));
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

function isValidMonth(monthStr) {
  return /^\d{4}-\d{2}$/.test(monthStr);
}

function todayIsoMonth() {
  return todayIsoDate().slice(0, 7);
}

function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function sendJson(res, status, data) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 1e6) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function serveStatic(reqPath, res) {
  const safePath = path.normalize(reqPath === "/" ? "/index.html" : reqPath);
  const fullPath = path.join(PUBLIC_DIR, safePath);
  if (!fullPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(fullPath, (err, content) => {
    if (err) {
      res.writeHead(404);
      return res.end("Not found");
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, { "Content-Type": MIME_TYPES[ext] || "application/octet-stream" });
    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  const pathname = url.pathname;

  try {
    if (req.method === "GET" && pathname === "/api/auth/status") {
      return sendJson(res, 200, { authenticated: isAuthenticated(req) });
    }

    if (req.method === "POST" && pathname === "/api/auth/login") {
      const body = await readJsonBody(req);
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!safeCompare(email, APP_EMAIL) || !safeCompare(password, APP_PASSWORD)) {
        return sendJson(res, 401, { error: "Invalid email or password" });
      }
      const token = signToken(`${APP_EMAIL}:${Date.now()}`);
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=2592000`
      });
      return res.end(JSON.stringify({ authenticated: true }));
    }

    if (req.method === "POST" && pathname === "/api/auth/logout") {
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Set-Cookie": `${COOKIE_NAME}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`
      });
      return res.end(JSON.stringify({ authenticated: false }));
    }

    if (pathname.startsWith("/api/") && !isAuthenticated(req)) {
      return sendJson(res, 401, { error: "Unauthorized" });
    }

    if (req.method === "GET" && pathname === "/api/backup") {
      const db = readDb();
      const filename = `maid-tracker-backup-${todayIsoDate()}.json`;
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`
      });
      return res.end(JSON.stringify(db, null, 2));
    }

    if (req.method === "POST" && pathname === "/api/restore") {
      const body = await readJsonBody(req);
      if (!body || typeof body !== "object" || !body.settings || !body.entries) {
        return sendJson(res, 400, { error: "Invalid backup JSON format" });
      }
      writeDb(body);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/data") {
      return sendJson(res, 200, readDb());
    }

    if (req.method === "PUT" && pathname === "/api/settings") {
      const body = await readJsonBody(req);
      const db = readDb();

      if (body.ratePerMeal !== undefined) {
        const parsed = Number(body.ratePerMeal);
        if (Number.isNaN(parsed) || parsed < 0) {
          return sendJson(res, 400, { error: "Invalid ratePerMeal" });
        }
        db.settings.ratePerMeal = parsed;
      }

      if (body.maidName !== undefined) {
        db.settings.maidName = String(body.maidName).trim() || "Cook / Maid";
      }

      writeDb(db);
      return sendJson(res, 200, db.settings);
    }

    if (pathname.startsWith("/api/entries/")) {
      const date = pathname.slice("/api/entries/".length);
      if (!isValidDate(date)) {
        return sendJson(res, 400, { error: "Date must be YYYY-MM-DD" });
      }

      if (req.method === "PUT") {
        if (date > todayIsoDate()) {
          return sendJson(res, 400, { error: "Cannot mark future dates" });
        }
        const body = await readJsonBody(req);
        const db = readDb();
        const parsedMeals = Number(body.meals);
        if (![0, 1, 2].includes(parsedMeals)) {
          return sendJson(res, 400, { error: "Meals must be 0, 1, or 2" });
        }

        const effectiveRate =
          body.rate !== undefined && !Number.isNaN(Number(body.rate)) && Number(body.rate) >= 0
            ? Number(body.rate)
            : db.settings.ratePerMeal;

        const total = parsedMeals * effectiveRate;
        let slot = body.slot;
        if (!slot) {
          slot = parsedMeals === 0 ? "none" : parsedMeals === 1 ? "morning" : "both";
        }

        db.entries[date] = {
          date,
          meals: parsedMeals,
          rate: effectiveRate,
          total,
          slot,
          note: body.note !== undefined ? String(body.note).slice(0, 200) : "",
          updatedAt: new Date().toISOString()
        };
        writeDb(db);
        return sendJson(res, 200, db.entries[date]);
      }

      if (req.method === "DELETE") {
        const db = readDb();
        delete db.entries[date];
        writeDb(db);
        return sendJson(res, 200, { ok: true });
      }
    }

    if (req.method === "POST" && pathname === "/api/payments") {
      const body = await readJsonBody(req);
      const parsedAmount = Number(body.amount);
      if (!isValidDate(body.date || "") || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
        return sendJson(res, 400, { error: "Valid date and positive amount required" });
      }
      const db = readDb();
      const payment = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        date: body.date,
        amount: parsedAmount,
        note: body.note ? String(body.note).slice(0, 200) : "",
        createdAt: new Date().toISOString()
      };
      db.payments.unshift(payment);
      writeDb(db);
      return sendJson(res, 201, payment);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/payments/")) {
      const id = pathname.slice("/api/payments/".length);
      const db = readDb();
      db.payments = db.payments.filter((p) => p.id !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/api/expenses") {
      const body = await readJsonBody(req);
      const parsedAmount = Number(body.amount);
      const reason = String(body.reason || "").trim();
      const category = String(body.category || "Personal").trim() || "Personal";
      const date = String(body.date || "");

      if (!isValidDate(date) || date > todayIsoDate()) {
        return sendJson(res, 400, { error: "Valid non-future date required" });
      }
      if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
        return sendJson(res, 400, { error: "Positive amount required" });
      }
      if (!reason) {
        return sendJson(res, 400, { error: "Reason is required" });
      }

      const db = readDb();
      const expense = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        date,
        amount: parsedAmount,
        reason: reason.slice(0, 200),
        category: category.slice(0, 40),
        createdAt: new Date().toISOString()
      };
      db.expenses.unshift(expense);
      writeDb(db);
      return sendJson(res, 201, expense);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/expenses/")) {
      const id = pathname.slice("/api/expenses/".length);
      const db = readDb();
      db.expenses = db.expenses.filter((e) => e.id !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "GET" && pathname === "/api/export/expenses-csv") {
      const db = readDb();
      const month = url.searchParams.get("month");
      const items = db.expenses
        .filter((e) => (!month ? true : e.date.startsWith(month)))
        .sort((a, b) => a.date.localeCompare(b.date));

      const rows = [["Date", "Category", "Amount", "Reason"]];
      for (const e of items) {
        const escapedReason = `"${(e.reason || "").replace(/"/g, '""')}"`;
        const escapedCat = `"${(e.category || "Personal").replace(/"/g, '""')}"`;
        rows.push([e.date, escapedCat, e.amount, escapedReason]);
      }

      const csv = rows.map((r) => r.join(",")).join("\n");
      const filename = month ? `expenses-${month}.csv` : "expenses-all.csv";
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`
      });
      return res.end(csv);
    }

    if (req.method === "POST" && pathname === "/api/emis") {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const emiType = body.emiType === "flexible" ? "flexible" : "fixed";
      const totalAmount = Number(body.totalAmount);
      const monthlyAmount = emiType === "flexible" ? 0 : Number(body.monthlyAmount);
      const carriedPaid = Number(body.carriedPaid || 0);
      const carriedInterest = Number(body.carriedInterest || 0);

      if (!name) return sendJson(res, 400, { error: "EMI name is required" });
      if (Number.isNaN(totalAmount) || totalAmount < 0) {
        return sendJson(res, 400, { error: "Valid totalAmount required" });
      }
      if (emiType === "fixed" && (Number.isNaN(monthlyAmount) || monthlyAmount < 0)) {
        return sendJson(res, 400, { error: "Valid monthlyAmount required" });
      }
      if (Number.isNaN(carriedPaid) || carriedPaid < 0 || Number.isNaN(carriedInterest) || carriedInterest < 0) {
        return sendJson(res, 400, { error: "Valid carried forward amounts required" });
      }

      const db = readDb();
      const emi = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: name.slice(0, 80),
        emiType,
        totalAmount,
        monthlyAmount,
        carriedPaid,
        carriedInterest,
        createdAt: new Date().toISOString()
      };
      db.emis.push(emi);
      writeDb(db);
      return sendJson(res, 201, emi);
    }

    if (req.method === "PUT" && pathname.startsWith("/api/emis/")) {
      const id = pathname.slice("/api/emis/".length);
      const body = await readJsonBody(req);
      const db = readDb();
      const emi = db.emis.find((x) => x.id === id);
      if (!emi) return sendJson(res, 404, { error: "EMI not found" });

      if (body.name !== undefined) {
        const trimmed = String(body.name).trim();
        if (!trimmed) return sendJson(res, 400, { error: "EMI name cannot be empty" });
        emi.name = trimmed.slice(0, 80);
      }
      if (body.emiType !== undefined) {
        emi.emiType = body.emiType === "flexible" ? "flexible" : "fixed";
        if (emi.emiType === "flexible") emi.monthlyAmount = 0;
      }
      if (body.totalAmount !== undefined) {
        const v = Number(body.totalAmount);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid totalAmount" });
        emi.totalAmount = v;
      }
      if (body.monthlyAmount !== undefined && emi.emiType !== "flexible") {
        const v = Number(body.monthlyAmount);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid monthlyAmount" });
        emi.monthlyAmount = v;
      }
      if (body.carriedPaid !== undefined) {
        const v = Number(body.carriedPaid);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid carriedPaid" });
        emi.carriedPaid = v;
      }
      if (body.carriedInterest !== undefined) {
        const v = Number(body.carriedInterest);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid carriedInterest" });
        emi.carriedInterest = v;
      }

      writeDb(db);
      return sendJson(res, 200, emi);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/emis/")) {
      const id = pathname.slice("/api/emis/".length);
      const db = readDb();
      db.emis = db.emis.filter((x) => x.id !== id);
      db.emiPayments = db.emiPayments.filter((p) => p.emiId !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/api/emi-payments") {
      const body = await readJsonBody(req);
      const emiId = String(body.emiId || "");
      const date = String(body.date || "");
      const amount = Number(body.amount);
      const interestAmount =
        body.interestAmount !== undefined && body.interestAmount !== ""
          ? Number(body.interestAmount)
          : 0;
      const principalAmount =
        body.principalAmount !== undefined && body.principalAmount !== ""
          ? Number(body.principalAmount)
          : amount - interestAmount;
      const note = String(body.note || "").trim();

      if (!isValidDate(date) || date > todayIsoDate()) {
        return sendJson(res, 400, { error: "Valid non-future date required" });
      }
      if (Number.isNaN(amount) || amount <= 0) {
        return sendJson(res, 400, { error: "Positive amount required" });
      }
      if (
        Number.isNaN(principalAmount) ||
        principalAmount < 0 ||
        Number.isNaN(interestAmount) ||
        interestAmount < 0
      ) {
        return sendJson(res, 400, { error: "Principal and interest must be non-negative" });
      }

      const db = readDb();
      const emi = db.emis.find((x) => x.id === emiId);
      if (!emi) return sendJson(res, 404, { error: "EMI not found" });

      const payment = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        emiId,
        date,
        amount,
        principalAmount,
        interestAmount,
        note: note.slice(0, 200),
        createdAt: new Date().toISOString()
      };
      db.emiPayments.unshift(payment);
      writeDb(db);
      return sendJson(res, 201, payment);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/emi-payments/")) {
      const id = pathname.slice("/api/emi-payments/".length);
      const db = readDb();
      db.emiPayments = db.emiPayments.filter((p) => p.id !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith("/api/emi-monthly/")) {
      const parts = pathname.slice("/api/emi-monthly/".length).split("/");
      if (parts.length !== 2) {
        return sendJson(res, 400, { error: "Expected /api/emi-monthly/YYYY-MM/emiId" });
      }
      const [month, emiId] = parts;
      if (!isValidMonth(month)) {
        return sendJson(res, 400, { error: "Month must be YYYY-MM" });
      }

      if (req.method === "PUT") {
        if (month > todayIsoMonth()) {
          return sendJson(res, 400, { error: "Cannot log future months" });
        }
        const body = await readJsonBody(req);
        const paid = Number(body.paid);
        const actualCut = Number(body.actualCut);
        const note = String(body.note || "").trim();

        if (Number.isNaN(paid) || paid < 0 || Number.isNaN(actualCut) || actualCut < 0) {
          return sendJson(res, 400, { error: "Paid and actualCut must be non-negative numbers" });
        }
        if (actualCut > paid) {
          return sendJson(res, 400, { error: "Actual cut cannot exceed total paid" });
        }

        const db = readDb();
        const emi = db.emis.find((x) => x.id === emiId);
        if (!emi) return sendJson(res, 404, { error: "EMI not found" });

        if (!db.emiMonthly[month]) db.emiMonthly[month] = {};
        db.emiMonthly[month][emiId] = {
          month,
          emiId,
          paid,
          actualCut,
          interest: paid - actualCut,
          note: note.slice(0, 200),
          updatedAt: new Date().toISOString()
        };
        writeDb(db);
        return sendJson(res, 200, db.emiMonthly[month][emiId]);
      }

      if (req.method === "DELETE") {
        const db = readDb();
        if (db.emiMonthly[month]) {
          delete db.emiMonthly[month][emiId];
          if (Object.keys(db.emiMonthly[month]).length === 0) {
            delete db.emiMonthly[month];
          }
          writeDb(db);
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    if (req.method === "GET" && pathname === "/api/export/emis-csv") {
      const db = readDb();
      const month = url.searchParams.get("month");
      const emiMap = Object.fromEntries(db.emis.map((e) => [e.id, e.name]));
      const rows = [["Month", "EMI Name", "Paid", "Actual Cut", "Interest", "Note"]];

      const months = Object.keys(db.emiMonthly)
        .filter((m) => (!month ? true : m === month))
        .sort();
      for (const m of months) {
        const byEmi = db.emiMonthly[m] || {};
        for (const emiId of Object.keys(byEmi)) {
          const r = byEmi[emiId];
          const escapedName = `"${(emiMap[emiId] || emiId).replace(/"/g, '""')}"`;
          const escapedNote = `"${(r.note || "").replace(/"/g, '""')}"`;
          rows.push([m, escapedName, r.paid, r.actualCut, r.interest, escapedNote]);
        }
      }

      const csv = rows.map((r) => r.join(",")).join("\n");
      const filename = month ? `emi-sheet-${month}.csv` : "emi-sheet-all.csv";
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`
      });
      return res.end(csv);
    }

    if (req.method === "GET" && pathname === "/api/export/csv") {
      const db = readDb();
      const month = url.searchParams.get("month");
      const dates = Object.keys(db.entries)
        .filter((d) => (!month ? true : d.startsWith(month)))
        .sort();

      const rows = [["Date", "Meals", "Slot", "RatePerMeal", "TotalAmount", "Note"]];
      for (const d of dates) {
        const e = db.entries[d];
        const escapedNote = `"${(e.note || "").replace(/"/g, '""')}"`;
        rows.push([e.date, e.meals, e.slot, e.rate, e.total, escapedNote]);
      }

      const csv = rows.map((r) => r.join(",")).join("\n");
      const filename = month ? `maid-meals-${month}.csv` : "maid-meals-all.csv";
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`
      });
      return res.end(csv);
    }

    if (req.method === "POST" && pathname === "/api/emis") {
      const body = await readJsonBody(req);
      const name = String(body.name || "").trim();
      const emiType = body.emiType === "flexible" ? "flexible" : "fixed";
      const totalAmount = Number(body.totalAmount);
      const monthlyAmount = emiType === "flexible" ? 0 : Number(body.monthlyAmount);
      const carriedPaid = Number(body.carriedPaid || 0);
      const carriedInterest = Number(body.carriedInterest || 0);

      if (!name) return sendJson(res, 400, { error: "EMI name is required" });
      if (Number.isNaN(totalAmount) || totalAmount < 0) {
        return sendJson(res, 400, { error: "Valid totalAmount required" });
      }
      if (emiType === "fixed" && (Number.isNaN(monthlyAmount) || monthlyAmount < 0)) {
        return sendJson(res, 400, { error: "Valid monthlyAmount required" });
      }
      if (Number.isNaN(carriedPaid) || carriedPaid < 0 || Number.isNaN(carriedInterest) || carriedInterest < 0) {
        return sendJson(res, 400, { error: "Valid carried forward amounts required" });
      }

      const db = readDb();
      const emi = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        name: name.slice(0, 80),
        emiType,
        totalAmount,
        monthlyAmount,
        carriedPaid,
        carriedInterest,
        createdAt: new Date().toISOString()
      };
      db.emis.push(emi);
      writeDb(db);
      return sendJson(res, 201, emi);
    }

    if (req.method === "PUT" && pathname.startsWith("/api/emis/")) {
      const id = pathname.slice("/api/emis/".length);
      const body = await readJsonBody(req);
      const db = readDb();
      const emi = db.emis.find((x) => x.id === id);
      if (!emi) return sendJson(res, 404, { error: "EMI not found" });

      if (body.name !== undefined) {
        const trimmed = String(body.name).trim();
        if (!trimmed) return sendJson(res, 400, { error: "EMI name cannot be empty" });
        emi.name = trimmed.slice(0, 80);
      }
      if (body.emiType !== undefined) {
        emi.emiType = body.emiType === "flexible" ? "flexible" : "fixed";
        if (emi.emiType === "flexible") emi.monthlyAmount = 0;
      }
      if (body.totalAmount !== undefined) {
        const v = Number(body.totalAmount);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid totalAmount" });
        emi.totalAmount = v;
      }
      if (body.monthlyAmount !== undefined && emi.emiType !== "flexible") {
        const v = Number(body.monthlyAmount);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid monthlyAmount" });
        emi.monthlyAmount = v;
      }
      if (body.carriedPaid !== undefined) {
        const v = Number(body.carriedPaid);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid carriedPaid" });
        emi.carriedPaid = v;
      }
      if (body.carriedInterest !== undefined) {
        const v = Number(body.carriedInterest);
        if (Number.isNaN(v) || v < 0) return sendJson(res, 400, { error: "Invalid carriedInterest" });
        emi.carriedInterest = v;
      }

      writeDb(db);
      return sendJson(res, 200, emi);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/emis/")) {
      const id = pathname.slice("/api/emis/".length);
      const db = readDb();
      db.emis = db.emis.filter((x) => x.id !== id);
      db.emiPayments = db.emiPayments.filter((p) => p.emiId !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/api/emi-payments") {
      const body = await readJsonBody(req);
      const emiId = String(body.emiId || "");
      const date = String(body.date || "");
      const amount = Number(body.amount);
      const interestAmount =
        body.interestAmount !== undefined && body.interestAmount !== ""
          ? Number(body.interestAmount)
          : 0;
      const principalAmount =
        body.principalAmount !== undefined && body.principalAmount !== ""
          ? Number(body.principalAmount)
          : amount - interestAmount;
      const note = String(body.note || "").trim();

      if (!isValidDate(date) || date > todayIsoDate()) {
        return sendJson(res, 400, { error: "Valid non-future date required" });
      }
      if (Number.isNaN(amount) || amount <= 0) {
        return sendJson(res, 400, { error: "Positive amount required" });
      }
      if (
        Number.isNaN(principalAmount) ||
        principalAmount < 0 ||
        Number.isNaN(interestAmount) ||
        interestAmount < 0
      ) {
        return sendJson(res, 400, { error: "Principal and interest must be non-negative" });
      }

      const db = readDb();
      const emi = db.emis.find((x) => x.id === emiId);
      if (!emi) return sendJson(res, 404, { error: "EMI not found" });

      const payment = {
        id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
        emiId,
        date,
        amount,
        principalAmount,
        interestAmount,
        note: note.slice(0, 200),
        createdAt: new Date().toISOString()
      };
      db.emiPayments.unshift(payment);
      writeDb(db);
      return sendJson(res, 201, payment);
    }

    if (req.method === "DELETE" && pathname.startsWith("/api/emi-payments/")) {
      const id = pathname.slice("/api/emi-payments/".length);
      const db = readDb();
      db.emiPayments = db.emiPayments.filter((p) => p.id !== id);
      writeDb(db);
      return sendJson(res, 200, { ok: true });
    }

    if (pathname.startsWith("/api/emi-monthly/")) {
      const parts = pathname.slice("/api/emi-monthly/".length).split("/");
      if (parts.length !== 2) {
        return sendJson(res, 400, { error: "Expected /api/emi-monthly/YYYY-MM/emiId" });
      }
      const [month, emiId] = parts;
      if (!isValidMonth(month)) {
        return sendJson(res, 400, { error: "Month must be YYYY-MM" });
      }

      if (req.method === "PUT") {
        if (month > todayIsoMonth()) {
          return sendJson(res, 400, { error: "Cannot log future months" });
        }
        const body = await readJsonBody(req);
        const paid = Number(body.paid);
        const actualCut = Number(body.actualCut);
        const note = String(body.note || "").trim();

        if (Number.isNaN(paid) || paid < 0 || Number.isNaN(actualCut) || actualCut < 0) {
          return sendJson(res, 400, { error: "Paid and actualCut must be non-negative numbers" });
        }
        if (actualCut > paid) {
          return sendJson(res, 400, { error: "Actual cut cannot exceed total paid" });
        }

        const db = readDb();
        const emi = db.emis.find((x) => x.id === emiId);
        if (!emi) return sendJson(res, 404, { error: "EMI not found" });

        if (!db.emiMonthly[month]) db.emiMonthly[month] = {};
        db.emiMonthly[month][emiId] = {
          month,
          emiId,
          paid,
          actualCut,
          interest: paid - actualCut,
          note: note.slice(0, 200),
          updatedAt: new Date().toISOString()
        };
        writeDb(db);
        return sendJson(res, 200, db.emiMonthly[month][emiId]);
      }

      if (req.method === "DELETE") {
        const db = readDb();
        if (db.emiMonthly[month]) {
          delete db.emiMonthly[month][emiId];
          if (Object.keys(db.emiMonthly[month]).length === 0) {
            delete db.emiMonthly[month];
          }
          writeDb(db);
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    if (req.method === "GET" && pathname === "/api/export/emis-csv") {
      const db = readDb();
      const month = url.searchParams.get("month");
      const emiMap = Object.fromEntries(db.emis.map((e) => [e.id, e.name]));
      const rows = [["Month", "EMI Name", "Paid", "Actual Cut", "Interest", "Note"]];

      const months = Object.keys(db.emiMonthly)
        .filter((m) => (!month ? true : m === month))
        .sort();
      for (const m of months) {
        const byEmi = db.emiMonthly[m] || {};
        for (const emiId of Object.keys(byEmi)) {
          const r = byEmi[emiId];
          const escapedName = `"${(emiMap[emiId] || emiId).replace(/"/g, '""')}"`;
          const escapedNote = `"${(r.note || "").replace(/"/g, '""')}"`;
          rows.push([m, escapedName, r.paid, r.actualCut, r.interest, escapedNote]);
        }
      }

      const csv = rows.map((r) => r.join(",")).join("\n");
      const filename = month ? `emi-sheet-${month}.csv` : "emi-sheet-all.csv";
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${filename}"`
      });
      return res.end(csv);
    }

    if (req.method === "GET") {
      return serveStatic(pathname, res);
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

ensureDb();
server.listen(PORT, () => {
  console.log(`Maid Meal Tracker running at http://localhost:${PORT}`);
});
