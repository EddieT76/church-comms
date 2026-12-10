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

async function infoPayload(req) {
  // Phones can't use loopback addresses, so never put them in the QR.
  // The Pi's own desk window connects via 127.0.0.1.
  const reqHost = (req.headers.host || "").replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
  const isLoopback = !reqHost || reqHost === "localhost" || reqHost === "::1" || reqHost.startsWith("127.");
  const hosts = [...(isLoopback ? [] : [reqHost]), ...lanIps()];
  if (hosts.length === 0) hosts.push("localhost");
  const unique = [...new Set(hosts.map((h) => `https://${h}:${HTTPS_PORT}`))];
  const qr = await QRCode.toDataURL(unique[0], { margin: 1, width: 360 });
  return {
    name: "church-comms",
    httpsPort: HTTPS_PORT,
    maxPeers: MAX_PEERS,
    urls: unique,
    qr,
  };
}

function boardPayload() {
  const list = [];
  for (const [name, members] of rooms) {
    list.push({
      name,
      members: [...members.entries()].map(([id, meta]) => ({ id, ...meta })),
    });
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  return { rooms: list };
}

app.get("/api/info", async (req, res) => {
  res.json(await infoPayload(req));
});

app.get("/api/qr", async (req, res) => {
  const target = String(req.query.url || "");
  if (!/^https:\/\//i.test(target)) {
    res.status(400).json({ error: "url must be https://" });
    return;
  }
  const qr = await QRCode.toDataURL(target, { margin: 1, width: 360 });
  res.json({ qr });
});

app.get("/api/board", (_req, res) => {
  res.json(boardPayload());
});

app.post("/api/kick", (req, res) => {
  const id = String(req.body?.id || "");
  const sock = id && io.sockets.sockets.get(id);
  if (!sock) {
    res.status(404).json({ ok: false, error: "not found" });
    return;
  }
  sock.emit("kicked", { reason: "Removed by desk" });
  sock.disconnect(true);
  res.json({ ok: true });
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

/** @type {Map<string, Map<string, { name: string, muted: boolean, ptt: boolean, speaking: boolean, role: string }>>} */
const rooms = new Map();

function roster(room) {
  const members = rooms.get(room);
  if (!members) return [];
  return [...members.entries()].map(([id, meta]) => ({ id, ...meta }));
}

function emitBoard() {
  io.to("mods").emit("board", boardPayload());
}

// Connection log for troubleshooting. Short socket ID and channel only:
// no IPs or phone names, so the log is safe to share.
function log(event, socket, extra = "") {
  const t = new Date().toISOString().replace("T", " ").slice(0, 19);
  console.log(`${t} ${event.padEnd(10)} ${socket.id.slice(0, 6)} ${extra}`.trimEnd());
}

function leave(socket, reason = "left") {
  const room = socket.data.room;
  if (!room) return;
  const members = rooms.get(room);
  if (members) {
    members.delete(socket.id);
    if (members.size === 0) rooms.delete(room);
  }
  log("leave", socket, `channel=${room} reason=${reason} now=${members?.size || 0}`);
  socket.to(room).emit("peer-left", { id: socket.id });
  socket.leave(room);
  socket.data.room = null;
  emitBoard();
}

io.on("connection", (socket) => {
  socket.on("mod-hello", (cb) => {
    socket.data.mod = true;
    socket.join("mods");
    cb?.({ ok: true, ...boardPayload() });
    socket.emit("board", boardPayload());
  });

  socket.on("join", ({ room, name, role } = {}, cb) => {
    try {
      room = String(room || "event")
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, "")
        .slice(0, 32);
      name = String(name || "Phone")
        .trim()
        .slice(0, 32) || "Phone";
      if (!room) room = "event";
      const isMod = role === "mod" || socket.data.mod;

      const existing = rooms.get(room) || new Map();
      const phones = [...existing.values()].filter((m) => m.role !== "mod").length;
      if (!isMod && phones >= MAX_PEERS) {
        log("full", socket, `channel=${room}`);
        cb?.({ ok: false, error: `Room full (${MAX_PEERS} devices max)` });
        return;
      }

      if (socket.data.room) leave(socket);

      existing.set(socket.id, {
        name,
        muted: true,
        ptt: true,
        speaking: false,
        role: isMod ? "mod" : "phone",
      });
      rooms.set(room, existing);
      socket.data.room = room;
      socket.data.name = name;
      socket.data.mod = isMod;
      socket.join(room);
      log("join", socket, `channel=${room} role=${isMod ? "desk" : "phone"} now=${existing.size}`);

      const others = roster(room).filter((p) => p.id !== socket.id);
      socket.to(room).emit("peer-joined", {
        id: socket.id,
        name,
        muted: true,
        ptt: true,
        role: isMod ? "mod" : "phone",
      });
      emitBoard();
      cb?.({ ok: true, id: socket.id, room, peers: others, maxPeers: MAX_PEERS, role: isMod ? "mod" : "phone" });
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
    if (typeof speaking === "boolean") meta.speaking = speaking;
    socket.to(room).emit("peer-state", {
      id: socket.id,
      muted: meta.muted,
      ptt: meta.ptt,
      speaking: meta.speaking,
      name: meta.name,
    });
    emitBoard();
  });

  socket.on("kick", ({ id } = {}, cb) => {
    if (!socket.data.mod) {
      cb?.({ ok: false, error: "mod only" });
      return;
    }
    const target = id && io.sockets.sockets.get(id);
    if (!target) {
      cb?.({ ok: false, error: "not found" });
      return;
    }
    target.emit("kicked", { reason: "Removed by desk" });
    target.disconnect(true);
    cb?.({ ok: true });
  });

  socket.on("leave", () => leave(socket));
  socket.on("disconnect", (reason) => {
    if (socket.data.room) leave(socket, reason.replace(/ /g, "-"));
    else log("disconnect", socket, `reason=${reason.replace(/ /g, "-")}`);
  });
});

httpsServer.listen(HTTPS_PORT, "0.0.0.0", () => {
  console.log(`Web Intercom HTTPS  https://0.0.0.0:${HTTPS_PORT}`);
  for (const ip of lanIps()) {
    console.log(`  phone URL         https://${ip}:${HTTPS_PORT}`);
    console.log(`  desk monitor      https://${ip}:${HTTPS_PORT}/mod`);
  }
});

httpServer.listen(HTTP_PORT, "0.0.0.0", () => {
  console.log(`HTTP redirect        http://0.0.0.0:${HTTP_PORT} → :${HTTPS_PORT}`);
});
