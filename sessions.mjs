// Reads what Claude Code already writes to disk. Nothing here writes to a session.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { home } from "./lib.mjs";
import { findPanes } from "./terminal.mjs";
import { closedRecords } from "./close.mjs";

const hookScript = fileURLToPath(new URL("./bin/hook.mjs", import.meta.url));

// Accounts are Claude config folders. Set them in ~/.walkabout/config.json as
// {"accounts": {"work": "~/.claude"}}, or let ~/.claude and ~/.claude-* be found.
export function accounts() {
  const expand = (p) => p.replace(/^~(?=\/|$)/, os.homedir());
  try {
    const config = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"));
    if (config.accounts) return Object.entries(config.accounts).map(([name, dir]) => ({ name, dir: expand(dir) }));
  } catch {}
  return fs
    .readdirSync(os.homedir())
    .filter((n) => n === ".claude" || n.startsWith(".claude-"))
    .map((n) => ({ name: n === ".claude" ? "default" : n.slice(8), dir: path.join(os.homedir(), n) }))
    .filter((a) => fs.existsSync(path.join(a.dir, "sessions")));
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

// Separate desktop app windows (--user-data-dir) share ~/.claude, but each runs Claude Code
// from its own data folder, so the program path says which window a session belongs to.
export function windowName(command) {
  const match = command.match(/\/([^/]+)\/claude-code(?:-[a-z]+)?\/.*?claude\.app\//);
  return match && match[1] !== "Claude" ? match[1] : null;
}

const windows = new Map();
function windowOf(pid, id) {
  const key = `${pid}:${id}`;
  if (!windows.has(key)) {
    let name = null;
    try {
      name = windowName(execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" }));
    } catch {}
    windows.set(key, name);
  }
  return windows.get(key);
}

export function liveSessions(list = accounts()) {
  const found = new Map();
  const copies = new Map(); // live processes per session: two means it can split
  for (const account of list) {
    const dir = path.join(account.dir, "sessions");
    let files = [];
    try {
      files = fs.readdirSync(dir).filter((f) => f.endsWith(".json"));
    } catch {}
    for (const file of files) {
      try {
        const s = JSON.parse(fs.readFileSync(path.join(dir, file), "utf8"));
        if (!s.sessionId || !alive(s.pid)) continue;
        copies.set(s.sessionId, (copies.get(s.sessionId) || 0) + 1);
        found.set(s.sessionId, {
          id: s.sessionId,
          pid: s.pid,
          entrypoint: s.entrypoint,
          accountDir: account.dir,
          account: windowOf(s.pid, s.sessionId) || account.name,
          name: s.name || path.basename(s.cwd || ""),
          folder: path.basename(s.cwd || ""),
          cwd: s.cwd || "",
          status: s.status || "unknown",
          connected: connected(s.cwd, account.dir, hookScript),
          updatedAt: s.statusUpdatedAt || s.updatedAt || s.startedAt || 0,
        });
      } catch {}
    }
  }
  const sessions = [...found.values()];
  const panes = findPanes(sessions.map((s) => s.pid));
  return sessions.map((s) => ({ ...s, copies: copies.get(s.id), pane: panes.get(s.pid) || null, terminal: Boolean(panes.get(s.pid)) }));
}

// Things Claude Code writes as "user" turns that the person never typed.
const injected = /^(<(task-notification|cross-session-message|side-sessions-event|local-command|command-|agent-message|ci-monitor-event)|Another Claude session|This session is being continued|\[Request interrupted|\[Subagent|Caveat:|Stop hook feedback)/;
// A wake from bin/wake.mjs arrives wrapped in a background task notice.
const woken = /Stop hook blocking error from command "[^"]*": The user replied from their glasses: ([\s\S]*?)\s*<\/system-reminder/;
const spoken = /^Stop hook feedback:\s*The user replied from (?:their glasses|the test client): ([\s\S]*)/;

// Messages in order. Text Claude wrote between tool calls is marked step: true;
// only the last text of each turn is the answer.
// Where the desktop app windows keep a record of each session (macOS).
function desktopStores() {
  const instances = path.join(os.homedir(), ".claude-instances");
  let names = [];
  try {
    names = fs.readdirSync(instances);
  } catch {}
  return [
    { window: null, dir: path.join(os.homedir(), "Library/Application Support/Claude/claude-code-sessions") },
    ...names.map((name) => ({ window: name, dir: path.join(instances, name, "claude-code-sessions") })),
  ];
}

// A conversation can be in more than one account's folder; the newest copy is the real one.
export function transcript(id, list = accounts()) {
  let best = null;
  for (const account of list) {
    const projects = path.join(account.dir, "projects");
    let dirs = [];
    try {
      dirs = fs.readdirSync(projects);
    } catch {}
    for (const dir of dirs) {
      const file = path.join(projects, dir, `${id}.jsonl`);
      try {
        const { mtimeMs, size } = fs.statSync(file);
        if (!best || mtimeMs > best.mtimeMs) best = { file, size, mtimeMs, account };
      } catch {}
    }
  }
  return best;
}

export const maxAgeMs = 5 * 86_400_000;

// Sessions used in the last five days with no running process: closed or archived in the desktop
// app, or closed here for being idle.
export function closedSessions(liveIds, { stores = desktopStores(), list = accounts(), records = closedRecords(), limit = 20, now = Date.now() } = {}) {
  const found = new Map();
  function add(id, window, name, cwd, updatedAt) {
    if (!id || liveIds.has(id) || found.has(id) || !(now - updatedAt <= maxAgeMs) || !fs.existsSync(cwd)) return;
    const copy = transcript(id, list);
    if (!copy) return;
    // The window's name only means something while the conversation is in the folder windows share.
    const account = copy.account.name === "default" && window ? window : copy.account.name;
    found.set(id, {
      id,
      pid: null,
      entrypoint: "claude-desktop",
      account,
      accountDir: copy.account.dir,
      name: name || path.basename(cwd),
      folder: path.basename(cwd),
      cwd,
      status: "closed",
      updatedAt,
      connected: false,
      terminal: false,
      pane: null,
      copies: 0,
    });
  }
  for (const r of records) add(r.id, r.account, r.name, r.cwd, r.updatedAt);
  for (const store of stores) {
    let files = [];
    try {
      files = fs.readdirSync(store.dir, { recursive: true }).filter((f) => f.endsWith(".json"));
    } catch {}
    for (const file of files) {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(store.dir, file), "utf8"));
        add(r.cliSessionId, store.window, r.title, r.cwd, r.lastActivityAt);
      } catch {}
    }
  }
  return [...found.values()].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit);
}

export function parseTranscript(text, limit = 40) {
  const messages = [];
  let answer = null;
  for (const line of text.split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if ((entry.type !== "user" && entry.type !== "assistant") || entry.isSidechain || entry.isCompactSummary) continue;
    const content = entry.message?.content;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
    for (const block of blocks) {
      if (block.type !== "text") continue;
      const wake = entry.type === "user" && block.text.match(woken);
      if (wake) {
        answer = null;
        messages.push({ role: "user", text: wake[1] });
        continue;
      }
      const said = block.text.replace(/<system-reminder[\s\S]*?<\/system-reminder[^>]*>/g, "").trim();
      if (!said) continue;
      if (entry.type === "assistant") {
        if (answer) answer.step = true;
        answer = { role: "assistant", text: said };
        messages.push(answer);
        continue;
      }
      const voice = said.match(spoken);
      const hidden = !voice && (entry.isMeta || injected.test(said) || (entry.origin && entry.origin.kind !== "human"));
      answer = null; // any new prompt, shown or not, starts a new turn
      if (!hidden) messages.push({ role: "user", text: voice ? voice[1] : said });
    }
  }
  return messages.slice(-limit);
}

// Whether the walkabout hooks are set up where this session would read them.
export function connected(cwd, accountDir, script) {
  const files = [path.join(accountDir, "settings.json")];
  if (cwd) files.push(path.join(cwd, ".claude", "settings.json"), path.join(cwd, ".claude", "settings.local.json"));
  return files.some((file) => {
    try {
      return fs.readFileSync(file, "utf8").includes(script);
    } catch {
      return false;
    }
  });
}

export function conversation(id, list = accounts()) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return [];
  const found = transcript(id, list);
  if (!found) return [];
  const length = Math.min(found.size, 2 * 1024 * 1024);
  const buffer = Buffer.alloc(length);
  const fd = fs.openSync(found.file, "r");
  fs.readSync(fd, buffer, 0, length, found.size - length);
  fs.closeSync(fd);
  return parseTranscript(buffer.toString("utf8"));
}
