// Reads what Claude Code already writes to disk. Nothing here writes to a session.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { home } from "./lib.mjs";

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
        found.set(s.sessionId, {
          id: s.sessionId,
          account: windowOf(s.pid, s.sessionId) || account.name,
          name: s.name || path.basename(s.cwd || ""),
          folder: path.basename(s.cwd || ""),
          status: s.status || "unknown",
          updatedAt: s.statusUpdatedAt || s.updatedAt || s.startedAt || 0,
        });
      } catch {}
    }
  }
  return [...found.values()];
}

export function parseTranscript(text, limit = 8) {
  const messages = [];
  for (const line of text.split("\n")) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    if ((entry.type !== "user" && entry.type !== "assistant") || entry.isMeta || entry.isSidechain) continue;
    const content = entry.message?.content;
    const blocks = typeof content === "string" ? [{ type: "text", text: content }] : content || [];
    for (const block of blocks) {
      if (block.type === "text" && block.text.trim()) messages.push({ role: entry.type, text: block.text.trim() });
    }
  }
  return messages.slice(-limit);
}

export function conversation(id, list = accounts()) {
  if (!/^[0-9a-f-]{36}$/.test(id)) return [];
  for (const account of list) {
    const projects = path.join(account.dir, "projects");
    let dirs = [];
    try {
      dirs = fs.readdirSync(projects);
    } catch {}
    for (const dir of dirs) {
      const file = path.join(projects, dir, `${id}.jsonl`);
      if (!fs.existsSync(file)) continue;
      const size = fs.statSync(file).size;
      const length = Math.min(size, 512 * 1024);
      const buffer = Buffer.alloc(length);
      const fd = fs.openSync(file, "r");
      fs.readSync(fd, buffer, 0, length, size - length);
      fs.closeSync(fd);
      return parseTranscript(buffer.toString("utf8"));
    }
  }
  return [];
}
