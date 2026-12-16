import test from "node:test";
import assert from "node:assert/strict";
import { createWaits } from "../waits.mjs";
import { parseTranscript, windowName } from "../sessions.mjs";
import { initial, render, step, wrap } from "../public/ui.js";

const approval = { hook_event_name: "PermissionRequest", session_id: "s", tool_name: "Bash", tool_input: { command: "ls" } };

test("hooks do not wait when nobody is watching", async () => {
  assert.equal(await createWaits().open(approval).done, null);
});

test("approval is answered once", async () => {
  const waits = createWaits();
  waits.seen();
  const { id, done } = waits.open(approval);
  assert.equal(waits.answer(id, { reply: "yes" }), false);
  assert.equal(waits.answer(id, { decision: "allow" }), true);
  assert.equal(waits.answer(id, { decision: "allow" }), false);
  assert.equal((await done).hookSpecificOutput.decision.behavior, "allow");
});

test("sessions go back to the computer when the glasses disappear", async () => {
  let time = 0;
  const waits = createWaits({ now: () => time });
  waits.seen();
  const { done } = waits.open({ hook_event_name: "Stop", session_id: "s" });
  time = 60_000;
  waits.sweep();
  assert.equal(await done, null);
});

test("transcript keeps what was said", () => {
  const lines = [
    { type: "user", message: { content: "hi" } },
    { type: "user", isMeta: true, message: { content: "hidden" } },
    { type: "assistant", message: { content: [{ type: "tool_use" }, { type: "text", text: "hello" }] } },
  ];
  assert.deepEqual(parseTranscript(lines.map(JSON.stringify).join("\n")).map((m) => m.text), ["hi", "hello"]);
});

test("screen fits and a quick double tap allows nothing", () => {
  assert.ok(wrap("x".repeat(100) + " word ".repeat(50)).every((l) => l.length <= 44));
  const session = { id: "s", name: "demo", status: "waiting", wait: { id: "w", kind: "approval", tool: "Bash", detail: "rm -rf build" } };
  let state = step({ ...initial(), sessions: [session] }, "tap").state;
  assert.match(render(state), /rm -rf build/);
  state = step(state, "tap").state;
  assert.deepEqual(step(state, "tap").answer, { id: "w", decision: "release" });
  state = step(step(state, "up").state, "up").state;
  assert.deepEqual(step(state, "tap").answer, { id: "w", decision: "allow" });
});

test("desktop windows are told apart by where they run from", () => {
  const run = (dir) => `/Users/x/${dir}/claude-code/2.1.0/abc/claude.app/Contents/MacOS/claude --verbose`;
  assert.equal(windowName(run(".claude-instances/work")), "work");
  assert.equal(windowName(run("Library/Application Support/Claude")), null);
  assert.equal(windowName("claude --resume x"), null);
});
