// walkabout: one server per machine. Serves the glasses app and takes hook calls.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { port, token, publicUrl } from "./lib.mjs";
import { liveSessions, closedSessions, conversation, maxAgeMs } from "./sessions.mjs";
import { closeStale } from "./close.mjs";
import { setting } from "./lib.mjs";
import { createWaits } from "./waits.mjs";
import { type, typable } from "./terminal.mjs";
import { movable, moveToTerminal } from "./move.mjs";
import { createPairing } from "./pairing.mjs";
import { transcribe } from "./transcribe.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pages = {
  "/": ["public/index.html", "text/html"],
  "/app.js": ["public/app.js", "text/javascript"],
  "/ui.js": ["public/ui.js", "text/javascript"],
  "/pretext.js": ["node_modules/@evenrealities/pretext/dist/font_measure.js", "text/javascript"],
  "/config.js": ["public/config.js", "text/javascript"],
  "/sdk.js": ["node_modules/@evenrealities/even_hub_sdk/dist/index.js", "text/javascript"],
};
const secret = Buffer.from(`Bearer ${token()}`);
const waits = createWaits();
const pairing = createPairing();
const moving = new Set();
setInterval(() => waits.sweep(), 5000).unref();

// "closeAfterHours" in config.json: close sessions that have been idle that long.
function closeIdle() {
  const pending = waits.list();
  const live = liveSessions().map((s) => ({ ...s, queued: waits.queued(s.id), wait: pending.find((w) => w.sessionId === s.id) }));
  for (const s of closeStale(live, Number(setting("closeAfterHours")) || 0)) console.log(`closed idle session: ${s.name}`);
}
setInterval(closeIdle, 5 * 60_000).unref();
setTimeout(closeIdle, 30_000).unref();

function authorized(request) {
  const given = Buffer.from(request.headers.authorization || "");
  return given.length === secret.length && crypto.timingSafeEqual(given, secret);
}

async function readJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 1_000_000) throw new Error("too large");
  }
  return JSON.parse(body);
}

// An installed Even Hub app calls from its own origin. The token is what protects the server.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

function send(response, status, data) {
  response.writeHead(status, { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" });
  response.end(data === undefined ? "" : JSON.stringify(data));
}

function sessionList() {
  const pending = waits.list();
  const rank = (s) => (s.wait ? 0 : s.status === "waiting" ? 1 : s.status === "busy" ? 2 : s.status === "closed" ? 4 : 3);
  const live = liveSessions();
  // Nothing untouched for five days is listed, unless it is asking for something.
  const recent = live.filter((s) => Date.now() - s.updatedAt <= maxAgeMs || pending.some((w) => w.sessionId === s.id));
  return [...recent, ...closedSessions(new Set(live.map((s) => s.id)))]
    .map((s) => ({ ...s, queued: waits.queued(s.id), reachable: waits.reachable(s.id), wait: pending.find((w) => w.sessionId === s.id) || null }))
    .map((s) => ({ ...s, movable: movable(s) }))
    .sort((a, b) => rank(a) - rank(b) || b.updatedAt - a.updatedAt);
}

async function handle(request, response) {
  const { pathname } = new URL(request.url, "http://x");
  if (request.method === "GET" && pages[pathname]) {
    const [file, type] = pages[pathname];
    response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    return fs.createReadStream(path.join(here, file)).pipe(response);
  }
  if (request.method === "OPTIONS") {
    response.writeHead(204, cors);
    return response.end();
  }
  // The one call without the token: trading a short code for it.
  if (request.method === "POST" && pathname === "/pair") {
    const { code } = await readJson(request);
    return pairing.redeem(code) ? send(response, 200, { token: token() }) : send(response, 403, { error: "wrong or expired code" });
  }
  if (!authorized(request)) return send(response, 401, { error: "unauthorized" });

  if (request.method === "POST" && pathname === "/api/pairing-code") return send(response, 200, pairing.start());

  if (request.method === "POST" && pathname === "/hook") {
    const { id, done } = waits.open(await readJson(request));
    response.on("close", () => id && waits.drop(id));
    const output = await done;
    if (response.destroyed) return;
    return output ? send(response, 200, output) : send(response, 204);
  }
  if (request.method === "POST" && pathname === "/wake") {
    const { session_id } = await readJson(request);
    const { done, drop } = waits.sleep(String(session_id));
    response.on("close", drop);
    const text = await done;
    if (response.destroyed) return;
    return text ? send(response, 200, { text }) : send(response, 204);
  }
  if (request.method === "GET" && pathname === "/api/sessions") {
    // The menu bar app only looks; it must not count as the glasses watching.
    if (!new URL(request.url, "http://x").searchParams.has("quiet")) waits.seen();
    return send(response, 200, { sessions: sessionList() });
  }
  const match = pathname.match(/^\/api\/sessions\/([0-9a-f-]{36})$/);
  if (request.method === "GET" && match) {
    waits.seen();
    return send(response, 200, { messages: conversation(match[1]) });
  }
  if (request.method === "POST" && pathname === "/api/say") {
    const { sessionId, text } = await readJson(request);
    const session = liveSessions().find((s) => s.id === sessionId);
    if (session?.terminal) {
      if (session.copies > 1) return send(response, 409, { error: "open in two places: close one first" });
      // Never type while a prompt or menu is open: Enter could answer it.
      if (session.status === "waiting" || waits.list().some((w) => w.sessionId === sessionId)) {
        return send(response, 409, { error: "answer its question first" });
      }
      const words = typable(text);
      if (!words) return send(response, 400, { error: "nothing to send" });
      type(session.pane, words);
      return send(response, 200, { result: "sent" });
    }
    if (!session?.connected) return send(response, 409, { error: "not connected" });
    const idle = session.status === "idle";
    if (idle && !waits.reachable(sessionId)) return send(response, 409, { error: "can't reach it until its next turn" });
    const result = waits.say(sessionId, text, { idle });
    return result ? send(response, 200, { result }) : send(response, 400, { error: "nothing to send" });
  }
  if (request.method === "POST" && pathname === "/api/transcribe") {
    waits.seen();
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 3_000_000) return send(response, 413, { error: "recording too long" });
      chunks.push(chunk);
    }
    try {
      return send(response, 200, { text: await transcribe(Buffer.concat(chunks)) });
    } catch (error) {
      return send(response, 502, { error: error.message });
    }
  }
  if (request.method === "POST" && pathname === "/api/move") {
    const { sessionId } = await readJson(request);
    const session = sessionList().find((s) => s.id === sessionId);
    if (!session?.movable || moving.has(sessionId)) return send(response, 409, { error: "not moved: it is busy or already moved" });
    moving.add(sessionId);
    try {
      return send(response, 200, { tmux: await moveToTerminal(session, session.accountDir) });
    } catch (error) {
      return send(response, 500, { error: `not moved: ${error.message}` });
    } finally {
      moving.delete(sessionId);
    }
  }
  if (request.method === "POST" && pathname === "/api/answer") {
    const body = await readJson(request);
    return waits.answer(body.id, body) ? send(response, 200, { ok: true }) : send(response, 409, { error: "no longer waiting" });
  }
  send(response, 404, { error: "not found" });
}

function tailscaleAddress() {
  for (const bin of ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    try {
      return execFileSync(bin, ["ip", "-4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")[0];
    } catch {}
  }
  return null;
}

// Hooks use 127.0.0.1; the glasses use the Tailscale address. Never all interfaces by default.
function listen(host) {
  const server = http.createServer((request, response) => {
    handle(request, response).catch(() => (response.headersSent ? response.end() : send(response, 400, { error: "bad request" })));
  });
  server.requestTimeout = 0;
  server.on("error", (error) => {
    console.error(`cannot listen on ${host}:${port}: ${error.code}`);
    process.exit(1);
  });
  server.listen(port, host, () => console.log(`listening on http://${host}:${port}`));
}

listen("127.0.0.1");
// With an https address in front, nothing else needs to listen.
if (publicUrl()) console.log(`reached through ${publicUrl()}`);

// Tailscale may not be up yet right after login.
function listenRemote() {
  const remote = process.env.WALKABOUT_HOST || tailscaleAddress();
  if (!remote) return setTimeout(listenRemote, 10_000);
  if (remote !== "127.0.0.1") listen(remote);
}
if (!publicUrl()) listenRemote();
