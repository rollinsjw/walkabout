// Closes sessions that have done nothing for a while. Closing only stops the process: the
// conversation is kept, listed under CLOSED, and can be reopened.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { home } from "./lib.mjs";

const record = () => path.join(home, "closed.json");

export function closedRecords() {
  try {
    return JSON.parse(fs.readFileSync(record(), "utf8"));
  } catch {
    return [];
  }
}

// Editors own their sessions, so only desktop app and terminal ones are closed.
export const stale = (s, hours, now = Date.now()) =>
  hours > 0 &&
  (s.entrypoint === "claude-desktop" || s.entrypoint === "cli") &&
  s.status === "idle" &&
  !s.wait &&
  !s.queued &&
  s.updatedAt > 0 &&
  now - s.updatedAt > hours * 3_600_000;

// A shell still running under the session is likely a background task; walkabout's own hooks are not.
export function working(pid, processes) {
  return processes
    .filter((p) => p.parent === pid)
    .some((p) => (/(^|\/)(ba|z)?sh( |$)/.test(p.command) && !p.command.includes("walkabout")) || working(p.pid, processes));
}

function processTable() {
  return execFileSync("/bin/ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 })
    .split("\n")
    .map((line) => line.match(/^\s*(\d+)\s+(\d+)\s+(.*)$/))
    .filter(Boolean)
    .map(([, pid, parent, command]) => ({ pid: Number(pid), parent: Number(parent), command }));
}

export function closeStale(sessions, hours) {
  const due = sessions.filter((s) => s.pid && stale(s, hours));
  if (!due.length) return [];
  const processes = processTable();
  const closed = due.filter((s) => !working(s.pid, processes));
  const keep = closedRecords().filter((r) => !closed.some((s) => s.id === r.id) && Date.now() - r.updatedAt < 5 * 86_400_000);
  for (const { id, account, accountDir, name, cwd, updatedAt } of closed) keep.push({ id, account, accountDir, name, cwd, updatedAt });
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  fs.writeFileSync(record(), JSON.stringify(keep, null, 2), { mode: 0o600 });
  for (const s of closed) {
    try {
      process.kill(s.pid, "SIGTERM");
    } catch {}
  }
  return closed;
}
