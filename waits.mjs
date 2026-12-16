// Hooks waiting on the glasses: held permission requests, and background wakes for finished turns.
import crypto from "node:crypto";

// Tools that ask the user a question of their own; allow/deny cannot answer them.
const unanswerable = new Set(["AskUserQuestion", "ExitPlanMode"]);

export function createWaits({ idleMs = 30_000, maxMs = 3_500_000, now = Date.now } = {}) {
  const pending = new Map();
  const queued = new Map();
  const sleepers = new Map(); // idle sessions with a background hook, by session id
  let lastSeen = -Infinity;
  const watched = () => now() - lastSeen < idleMs;

  function finish(id, output) {
    const wait = pending.get(id);
    if (!wait) return false;
    pending.delete(id);
    clearTimeout(wait.timer);
    wait.resolve(output);
    return true;
  }

  return {
    seen() {
      lastSeen = now();
    },
    // Holds a permission request. Resolves with the hook's JSON output, or null to leave it to the computer.
    open(event) {
      const approval = event.hook_event_name === "PermissionRequest";
      if (!approval || !watched() || unanswerable.has(event.tool_name)) return { done: Promise.resolve(null) };
      const id = crypto.randomUUID();
      const input = event.tool_input || {};
      const done = new Promise((resolve) => {
        const timer = setTimeout(() => finish(id, null), maxMs);
        pending.set(id, {
          resolve,
          timer,
          view: {
            id,
            sessionId: event.session_id,
            kind: "approval",
            tool: event.tool_name || null,
            detail: String(input.command || input.file_path || input.url || JSON.stringify(input)).slice(0, 600),
          },
        });
      });
      return { id, done };
    },
    answer(id, { decision }) {
      if (!pending.has(id)) return false;
      if (decision === "release") return finish(id, null);
      if (decision !== "allow" && decision !== "deny") return false;
      const body = decision === "deny" ? { behavior: "deny", message: "Denied from the glasses." } : { behavior: "allow" };
      return finish(id, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: body } });
    },
    // A background hook waiting to wake an idle session. One per session; the newest wins.
    sleep(sessionId) {
      sleepers.get(sessionId)?.(null);
      let wake;
      const done = new Promise((resolve) => (wake = resolve));
      // A message sent while the session was busy goes out as soon as its turn ends.
      const later = queued.get(sessionId);
      queued.delete(sessionId);
      if (later && now() - later.at < maxMs) wake(later.text);
      else sleepers.set(sessionId, wake);
      const drop = () => {
        if (sleepers.get(sessionId) === wake) sleepers.delete(sessionId);
        wake(null);
      };
      return { done, drop };
    },
    reachable: (sessionId) => sleepers.has(sessionId),
    // Wake an idle session now; otherwise keep the message until its turn ends.
    say(sessionId, text, { idle = false } = {}) {
      const said = String(text || "").trim();
      if (!said) return null;
      const wake = idle && sleepers.get(sessionId);
      if (wake) {
        sleepers.delete(sessionId);
        wake(said);
        return "woken";
      }
      queued.set(sessionId, { text: said, at: now() });
      return "queued";
    },
    queued: (sessionId) => queued.has(sessionId),
    drop(id) {
      finish(id, null);
    },
    // Glasses gone: give every held session back to the computer.
    sweep() {
      if (!watched()) for (const id of [...pending.keys()]) finish(id, null);
    },
    list: () => [...pending.values()].map((w) => w.view),
  };
}
