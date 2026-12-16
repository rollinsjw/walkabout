// Hooks that are holding a session open until the glasses answer.
import crypto from "node:crypto";

// Tools that ask the user a question of their own; allow/deny cannot answer them.
const unanswerable = new Set(["AskUserQuestion", "ExitPlanMode"]);

export function createWaits({ idleMs = 30_000, maxMs = 3_500_000, now = Date.now } = {}) {
  const pending = new Map();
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
    // Resolves with the hook's JSON output, or null to leave the session to the computer.
    open(event) {
      const approval = event.hook_event_name === "PermissionRequest";
      if (!approval && event.hook_event_name !== "Stop") return { done: Promise.resolve(null) };
      if (!watched() || unanswerable.has(event.tool_name)) return { done: Promise.resolve(null) };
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
            kind: approval ? "approval" : "reply",
            tool: event.tool_name || null,
            detail: approval ? String(input.command || input.file_path || input.url || JSON.stringify(input)).slice(0, 600) : null,
          },
        });
      });
      return { id, done };
    },
    answer(id, { decision, reply }) {
      const kind = pending.get(id)?.view.kind;
      if (!kind) return false;
      if (decision === "release") return finish(id, null);
      if (kind === "approval" && (decision === "allow" || decision === "deny")) {
        const body = decision === "deny" ? { behavior: "deny", message: "Denied from the glasses." } : { behavior: "allow" };
        return finish(id, { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: body } });
      }
      if (kind === "reply" && typeof reply === "string" && reply.trim()) {
        return finish(id, { decision: "block", reason: `The user replied from their glasses: ${reply.trim()}` });
      }
      return false;
    },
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
