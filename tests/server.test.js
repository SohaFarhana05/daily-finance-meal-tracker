const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "maid-tracker-test-"));
process.env.DATA_DIR = tmpDir;
process.env.APP_EMAIL = "test@example.com";
process.env.APP_PASSWORD = "secret-pass";

const { readDb } = require("../src/db");
const { signToken, isAuthenticated, safeCompare } = require("../src/auth");
const { handleApi } = require("../src/routes/api");
const { todayIsoDate, todayIsoMonth } = require("../src/utils");

function mockReq(method, urlPath, bodyObj = null, cookie = "") {
  const req = new EventEmitter();
  req.method = method;
  req.url = urlPath;
  req.headers = { host: "localhost:3000" };
  if (cookie) req.headers.cookie = cookie;
  process.nextTick(() => {
    if (bodyObj !== null) req.emit("data", JSON.stringify(bodyObj));
    req.emit("end");
  });
  return req;
}

function mockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...this.headers, ...headers };
    },
    setHeader(k, v) {
      this.headers[k] = v;
    },
    end(chunk = "") {
      this.body += chunk;
    }
  };
  return res;
}

test.after(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("readDb initializes default settings and 3 starter EMIs", () => {
  const db = readDb();
  assert.equal(db.settings.ratePerMeal, 125);
  assert.equal(db.emis.length, 3);
  assert.equal(db.emis[0].emiType, "flexible");
  assert.equal(db.emis[1].emiType, "fixed");
});

test("auth helpers validate signed tokens and timing-safe compare", () => {
  assert.equal(safeCompare("abc", "abc"), true);
  assert.equal(safeCompare("abc", "abd"), false);
  const token = signToken("test@example.com:123");
  assert.equal(isAuthenticated({ headers: { cookie: `maid_session=${encodeURIComponent(token)}` } }), true);
  assert.equal(isAuthenticated({ headers: { cookie: "maid_session=tampered.token" } }), false);
});

test("API healthcheck works without auth and protected routes require auth", async () => {
  const resHealth = mockRes();
  await handleApi(mockReq("GET", "/api/health"), resHealth, new URL("http://localhost/api/health"));
  assert.equal(resHealth.statusCode, 200);
  assert.equal(JSON.parse(resHealth.body).status, "ok");

  const resUnauth = mockRes();
  await handleApi(mockReq("GET", "/api/data"), resUnauth, new URL("http://localhost/api/data"));
  assert.equal(resUnauth.statusCode, 401);
});

test("API login, meal logging, future-date blocking, and EMI interest calculation", async () => {
  const resLogin = mockRes();
  await handleApi(
    mockReq("POST", "/api/auth/login", { email: "test@example.com", password: "secret-pass" }),
    resLogin,
    new URL("http://localhost/api/auth/login")
  );
  assert.equal(resLogin.statusCode, 200);
  const cookie = resLogin.headers["Set-Cookie"].split(";")[0];

  // Future date blocked
  const resFuture = mockRes();
  await handleApi(
    mockReq("PUT", "/api/entries/2099-01-01", { meals: 2, rate: 125 }, cookie),
    resFuture,
    new URL("http://localhost/api/entries/2099-01-01")
  );
  assert.equal(resFuture.statusCode, 400);

  // Today meal saved
  const today = todayIsoDate();
  const resMeal = mockRes();
  await handleApi(
    mockReq("PUT", `/api/entries/${today}`, { meals: 2, rate: 125 }, cookie),
    resMeal,
    new URL(`http://localhost/api/entries/${today}`)
  );
  assert.equal(resMeal.statusCode, 200);
  assert.equal(JSON.parse(resMeal.body).total, 250);

  // Monthly EMI auto-calculates interest = paid - actualCut
  const month = todayIsoMonth();
  const resEmi = mockRes();
  await handleApi(
    mockReq("PUT", `/api/emi-monthly/${month}/emi-2`, { paid: 5000, actualCut: 4200 }, cookie),
    resEmi,
    new URL(`http://localhost/api/emi-monthly/${month}/emi-2`)
  );
  assert.equal(resEmi.statusCode, 200);
  assert.equal(JSON.parse(resEmi.body).interest, 800);
});
