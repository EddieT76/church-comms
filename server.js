import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import express from "express";
import { Server } from "socket.io";
import QRCode from "qrcode";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const CERT_DIR = path.join(__dirname, "certs");
const KEY = path.join(CERT_DIR, "key.pem");
const CRT = path.join(CERT_DIR, "cert.pem");

const HTTPS_PORT = Number(process.env.HTTPS_PORT || 8443);
const HTTP_PORT = Number(process.env.HTTP_PORT || 3080);
const MAX_PEERS = Number(process.env.MAX_PEERS || 8);

function lanIps() {
  const out = [];
  for (const addrs of Object.values(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family === "IPv4" && !a.internal) out.push(a.address);
    }
  }
  return out;
}

if (!fs.existsSync(KEY) || !fs.existsSync(CRT)) {
  console.log("No TLS cert yet — generating one…");
  const r = spawnSync(process.execPath, [path.join(__dirname, "scripts", "gen-cert.js")], {
    stdio: "inherit",
  });
  if (r.status !== 0) {
    console.error("Failed to generate TLS certificate (need openssl).");
    process.exit(1);
  }
}

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "32kb" }));
app.use(express.static(PUBLIC, { extensions: ["html"] }));

app.get("/api/info", async (req, res) => {
  const proto = req.secure || req.headers["x-forwarded-proto"] === "https" ? "https" : "https";
  const host = (req.headers.host || "").split(":")[0] || lanIps()[0] || "localhost";
  const urls = [
    `https://${host}:${HTTPS_PORT}`,
    ...lanIps().map((ip) => `https://${ip}:${HTTPS_PORT}`),
  ];
  const unique = [...new Set(urls)];
  const qr = await QRCode.toDataURL(unique[0], { margin: 1, width: 320 });
  res.json({
    name: "web-intercom",
    httpsPort: HTTPS_PORT,
    maxPeers: MAX_PEERS,
    urls: unique,
    qr,
  });
});

app.get("/api/qr", async (req, res) => {
  const target = String(req.query.url || "");
  if (!/^https:\/\//i.test(target)) {
    res.status(400).json({ error: "url must be https://" });
    return;
  }
  const qr = await QRCode.toDataURL(target, { margin: 1, width: 320 });
  res.json({ qr });
});

const tls = {
  key: fs.readFileSync(KEY),
  cert: fs.readFileSync(CRT),
};

const httpsServer = https.createServer(tls, app);
const httpServer = http.createServer((req, res) => {
  const host = (req.headers.host || "localhost").split(":")[0];
  const loc = `https://${host}:${HTTPS_PORT}${req.url || "/"}`;
  res.writeHead(302, { Location: loc });
  res.end(`Use HTTPS: ${loc}\n`);
});

const io = new Server(httpsServer, {
  cors: { origin: true },
  pingInterval: 10000,
  pingTimeout: 20000,
});

/** @type {Map<string, Map<string, { name: string, muted: boolean, ptt: boolean }>>} */
const rooms = new Map();

function roster(room) {
  const members = rooms.get(room);
  if (!members) return [];
  return [...members.entries()].map(([id, meta]) => ({ id, ...meta }));
}

function leave(socket) {
  const room = socket.data.room;
  if (!room) return;
  const members = rooms.get(room);
  if (members) {
    members.delete(socket.id);
    if (members.size === 0) rooms.delete(room);
  }
  socket.to(room).emit("peer-left", { id: socket.id });
  socket.leave(room);
  socket.data.room = null;
}

io.on("connection", (socket) => {
  socket.on("join", ({ room, name } = {}, cb) => {
    try {
      room = String(room || "lounge")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .slice(0, 32);
      name = String(name || "Phone")
        .trim()
        .slice(0, 32) || "Phone";
      if (!room) room = "lounge";

      const existing = rooms.get(room) || new Map();
      if (existing.size >= MAX_PEERS) {
        cb?.({ ok: false, error: `Room full (${MAX_PEERS} devices max)` });
        return;
      }

      if (socket.data.room) leave(socket);

      existing.set(socket.id, { name, muted: true, ptt: true });
      rooms.set(room, existing);
      socket.data.room = room;
      socket.data.name = name;
      socket.join(room);

      const others = roster(room).filter((p) => p.id !== socket.id);
      socket.to(room).emit("peer-joined", { id: socket.id, name, muted: true, ptt: true });
      cb?.({ ok: true, id: socket.id, room, peers: others, maxPeers: MAX_PEERS });
    } catch (err) {
      cb?.({ ok: false, error: String(err.message || err) });
    }
  });

  socket.on("signal", ({ to, data } = {}) => {
    if (!to || !data || !socket.data.room) return;
    const members = rooms.get(socket.data.room);
    if (!members?.has(to)) return;
    io.to(to).emit("signal", { from: socket.id, data });
  });

  socket.on("state", ({ muted, ptt, speaking } = {}) => {
    const room = socket.data.room;
    if (!room) return;
    const meta = rooms.get(room)?.get(socket.id);
    if (!meta) return;
    if (typeof muted === "boolean") meta.muted = muted;
    if (typeof ptt === "boolean") meta.ptt = ptt;
    socket.to(room).emit("peer-state", {
      id: socket.id,
      muted: meta.muted,
      ptt: meta.ptt,
      speaking: !!speaking,
    });
  });

  socket.on("leave", () => leave(socket));
  socket.on("disconnect", () => leave(socket));
});

httpsServer.listen(HTTPS_PORT, "0.0.0.0", () => {
  console.log(`Web Intercom HTTPS  https://0.0.0.0:${HTTPS_PORT}`);
  for (const ip of lanIps()) {
    console.log(`  phone URL         https://${ip}:${HTTPS_PORT}`);
  }
});

httpServer.listen(HTTP_PORT, "0.0.0.0", () => {
  console.log(`HTTP redirect        http://0.0.0.0:${HTTP_PORT} → :${HTTPS_PORT}`);
});
