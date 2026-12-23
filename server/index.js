"use strict";

const http = require("http");
const fs = require("fs");
const path = require("path");
const { WebSocketServer } = require("ws");
const {
  CONFIG,
  createMatch,
  applyInput,
  tickMatch,
  resetMatch,
  snapshot,
} = require("./game");
const { createBrain, think } = require("./ai");

const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "..", "public");
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ROOMS = 400;
const MAX_MSG = 1024;
const ROOM_IDLE_MS = 10 * 60 * 1000;
const DT = 1 / CONFIG.tickHz;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const rooms = new Map();

function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function randomCode() {
  let code = "";
  for (let i = 0; i < 4; i += 1) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return rooms.has(code) ? randomCode() : code;
}

function sanitizeCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

function roomPublic(room) {
  return {
    code: room.code,
    seats: room.seats.map((s) => Boolean(s && s.ws && s.ws.readyState === 1)),
  };
}

function broadcast(room, payload) {
  for (const seat of room.seats) {
    if (seat && seat.ws) send(seat.ws, payload);
  }
}

function startPayload(room) {
  return {
    type: "start",
    code: room.code,
    mode: room.ai ? "ai" : "pvp",
    names: room.ai ? ["青锋", "电脑"] : ["青锋", "赤焰"],
    state: snapshot(room.match),
  };
}

function leaveRoom(ws, reason) {
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  if (!room) {
    ws.roomCode = null;
    ws.slot = null;
    return;
  }
  const slot = ws.slot;
  if (slot === 0 || slot === 1) {
    if (room.seats[slot] && room.seats[slot].ws === ws) room.seats[slot] = null;
  }
  ws.roomCode = null;
  ws.slot = null;

  if (room.ai) {
    rooms.delete(room.code);
    return;
  }

  const other = room.seats[0] || room.seats[1];
  if (other && other.ws) {
    send(other.ws, {
      type: "opponent_left",
      reason: reason || "disconnect",
      message: "对手已离开房间",
    });
    other.ws.roomCode = null;
    other.ws.slot = null;
    room.seats[0] = null;
    room.seats[1] = null;
  }
  rooms.delete(room.code);
}

function startRoom(room) {
  room.match = createMatch();
  room.started = true;
  room.lastActive = Date.now();
  broadcast(room, startPayload(room));
}

function startAiMatch(ws) {
  if (rooms.size >= MAX_ROOMS) {
    send(ws, { type: "error", message: "房间已满，请稍后再试" });
    return;
  }
  leaveRoom(ws, "switch");
  const code = randomCode();
  const room = {
    code,
    ai: true,
    seats: [{ ws }, { ai: true }],
    match: createMatch(),
    brain: createBrain(),
    started: true,
    lastActive: Date.now(),
  };
  rooms.set(code, room);
  ws.roomCode = code;
  ws.slot = 0;
  send(ws, startPayload(room));
}

function createRoom(ws) {
  if (rooms.size >= MAX_ROOMS) {
    send(ws, { type: "error", message: "房间已满，请稍后再试" });
    return;
  }
  leaveRoom(ws, "switch");
  const code = randomCode();
  const room = {
    code,
    seats: [{ ws }, null],
    match: null,
    started: false,
    lastActive: Date.now(),
  };
  rooms.set(code, room);
  ws.roomCode = code;
  ws.slot = 0;
  send(ws, { type: "created", code, slot: 0, you: "青锋" });
}

function joinRoom(ws, rawCode) {
  const code = sanitizeCode(rawCode);
  const room = rooms.get(code);
  if (!room) {
    send(ws, { type: "error", message: "房间不存在或已关闭" });
    return;
  }
  if (room.seats[0] && room.seats[1]) {
    send(ws, { type: "error", message: "房间已满" });
    return;
  }
  if (room.started) {
    send(ws, { type: "error", message: "对局已经开始" });
    return;
  }
  leaveRoom(ws, "switch");
  const slot = room.seats[0] ? 1 : 0;
  room.seats[slot] = { ws };
  room.lastActive = Date.now();
  ws.roomCode = code;
  ws.slot = slot;
  send(ws, {
    type: "joined",
    code,
    slot,
    you: slot === 0 ? "青锋" : "赤焰",
  });
  const host = room.seats[slot === 0 ? 1 : 0];
  if (host) send(host.ws, { type: "opponent_joined", code });
  if (room.seats[0] && room.seats[1]) startRoom(room);
}

function handleMessage(ws, data) {
  let msg;
  try {
    msg = JSON.parse(data);
  } catch {
    send(ws, { type: "error", message: "消息格式无效" });
    return;
  }
  if (!msg || typeof msg !== "object") return;
  const type = msg.type;

  if (type === "ping") {
    send(ws, { type: "pong", t: msg.t || Date.now() });
    return;
  }
  if (type === "create") {
    createRoom(ws);
    return;
  }
  if (type === "ai") {
    startAiMatch(ws);
    return;
  }
  if (type === "join") {
    joinRoom(ws, msg.code);
    return;
  }
  if (type === "leave") {
    leaveRoom(ws, "leave");
    send(ws, { type: "left" });
    return;
  }

  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  if (!room || (ws.slot !== 0 && ws.slot !== 1)) {
    send(ws, { type: "error", message: "你还不在房间里" });
    return;
  }
  room.lastActive = Date.now();

  if (type === "input") {
    if (!room.match || room.match.phase === "ended") return;
    applyInput(room.match.fighters[ws.slot], msg);
    return;
  }

  if (type === "rematch") {
    if (!room.match || room.match.phase !== "ended") return;
    room.match.rematch[ws.slot] = true;
    if (room.ai) {
      room.match.rematch[1] = true;
      resetMatch(room.match);
      room.brain = createBrain();
      broadcast(room, startPayload(room));
      return;
    }
    broadcast(room, { type: "state", state: snapshot(room.match) });
    if (room.match.rematch[0] && room.match.rematch[1]) {
      resetMatch(room.match);
      broadcast(room, startPayload(room));
    }
    return;
  }
}

function safePublicPath(urlPath) {
  const decoded = decodeURIComponent((urlPath || "/").split("?")[0]);
  const rel = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!resolved.startsWith(PUBLIC_DIR)) return null;
  return resolved;
}

function serveStatic(req, res) {
  const filePath = safePublicPath(req.url);
  if (!filePath) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      if (req.url && !path.extname(req.url.split("?")[0])) {
        fs.readFile(path.join(PUBLIC_DIR, "index.html"), (err2, html) => {
          if (err2) {
            res.writeHead(404);
            res.end("Not found");
            return;
          }
          res.writeHead(200, { "Content-Type": MIME[".html"], "Cache-Control": "no-store" });
          res.end(html);
        });
        return;
      }
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const pathname = (req.url || "/").split("?")[0];
  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  serveStatic(req, res);
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_MSG });

wss.on("connection", (ws) => {
  ws.roomCode = null;
  ws.slot = null;
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });
  send(ws, { type: "hello", tickHz: CONFIG.tickHz });
  ws.on("message", (data) => {
    const text = typeof data === "string" ? data : data.toString("utf8");
    if (text.length > MAX_MSG) return;
    handleMessage(ws, text);
  });
  ws.on("close", () => leaveRoom(ws, "disconnect"));
  ws.on("error", () => leaveRoom(ws, "disconnect"));
});

setInterval(() => {
  for (const room of rooms.values()) {
    if (!room.started || !room.match) continue;
    if (room.match.phase !== "ended") {
      if (room.ai) applyInput(room.match.fighters[1], think(room.brain, room.match, 1));
      tickMatch(room.match, DT);
    }
    broadcast(room, { type: "state", state: snapshot(room.match) });
  }
}, 1000 / CONFIG.tickHz);

setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  for (const [code, room] of rooms) {
    if (now - room.lastActive > ROOM_IDLE_MS) {
      for (const seat of room.seats) {
        if (seat && seat.ws) {
          send(seat.ws, { type: "error", message: "房间超时已关闭" });
          leaveRoom(seat.ws, "timeout");
        }
      }
      rooms.delete(code);
    }
  }
}, 15000);

server.listen(PORT, HOST, () => {
  console.log(`一线对决已启动: http://${HOST}:${PORT}`);
});

function shutdown() {
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
