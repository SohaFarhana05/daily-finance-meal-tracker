const http = require("http");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");
const { PORT, PUBLIC_DIR } = require("./src/config");
const { ensureDb } = require("./src/db");
const { handleApi } = require("./src/routes/api");
const { sendJson } = require("./src/utils");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function setSecurityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "same-origin");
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
  setSecurityHeaders(res);
  const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  try {
    if (url.pathname.startsWith("/api/")) {
      return await handleApi(req, res, url);
    }
    if (req.method === "GET") {
      return serveStatic(url.pathname, res);
    }
    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    console.error(`[${new Date().toISOString()}] ${req.method} ${url.pathname} error:`, err.message);
    return sendJson(res, 500, { error: err.message || "Internal server error" });
  }
});

ensureDb();
server.listen(PORT, () => {
  console.log(`Daily Finance & Meal Tracker running at http://localhost:${PORT}`);
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
