import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { createPairing } from "../pairing.mjs";
import { paneFor, typable } from "../terminal.mjs";
import { movable, resumeCommand } from "../move.mjs";
import { stale, working } from "../close.mjs";
import { createWaits } from "../waits.mjs";
import { closedSessions, parseTranscript, windowName } from "../sessions.mjs";
import { measureTextWrap } from "@evenrealities/pretext";
import { chunks, initial, inner, render, step } from "../public/ui.js";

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
  const { done } = waits.open(approval);
  time = 60_000;
  waits.sweep();
  assert.equal(await done, null);
});

test("a finished turn is never held", async () => {
  const waits = createWaits();
  waits.seen();
  assert.equal(await waits.open({ hook_event_name: "Stop", session_id: "s" }).done, null);
});

test("transcript keeps what was said", () => {
  const lines = [
    { type: "user", message: { content: "hi" } },
    { type: "user", isMeta: true, message: { content: "hidden" } },
    { type: "assistant", message: { content: [{ type: "tool_use" }, { type: "text", text: "hello" }] } },
  ];
  assert.deepEqual(parseTranscript(lines.map(JSON.stringify).join("\n")).map((m) => m.text), ["hi", "hello"]);
});

const session = (more) => ({ id: "s", account: "a", name: "demo", connected: true, status: "busy", wait: null, ...more });
const run = (state, ...keys) => keys.reduce((r, key) => step(r.state, key), { state });

test("screen fits and a quick double tap allows nothing", () => {
  const wait = { id: "w", kind: "approval", tool: "Bash", detail: "rm -rf build" };
  const state = run({ ...initial(), sessions: [session({ wait })] }, "tap").state;
  assert.match(render(state).body, /rm -rf build/);
  assert.deepEqual(run(state, "tap", "tap").answer, { id: "w", decision: "release" });
  assert.deepEqual(run(state, "tap", "up", "up", "tap").answer, { id: "w", decision: "allow" });
});

test("a spoken message is confirmed before it is sent", () => {
  let result = run({ ...initial(), sessions: [session()] }, "tap", "tap", "tap");
  assert.equal(result.record, "start");
  result = run(result.state, "tap");
  assert.equal(result.record, "stop");
  const confirm = { ...result.state, mode: "confirm", draft: "add tests" };
  assert.equal(run(confirm, "back").say, undefined);
  assert.deepEqual(run(confirm, "tap").say, { sessionId: "s", text: "add tests" });
});

test("holding records for the highlighted session and letting go stops", () => {
  const start = { ...initial(), sessions: [session()] };
  const held = run(start, "hold");
  assert.equal(held.record, "start");
  assert.equal(held.state.target, "s");
  assert.equal(run(held.state, "tap").record, undefined);
  assert.equal(run(held.state, "release").record, "stop");
  assert.equal(run({ ...initial(), sessions: [session({ status: "idle" })] }, "hold").record, undefined);
});

test("a message to a working session is delivered when it stops", async () => {
  const waits = createWaits();
  assert.equal(waits.say("s", "add tests"), "queued");
  assert.equal(await waits.sleep("s").done, "add tests");
  assert.equal(waits.queued("s"), false);
});

test("an idle session is woken, and only the newest wait counts", async () => {
  const waits = createWaits();
  const old = waits.sleep("s");
  const current = waits.sleep("s");
  assert.equal(await old.done, null);
  old.drop();
  assert.equal(waits.reachable("s"), true);
  assert.equal(waits.say("s", "what changed?", { idle: true }), "woken");
  assert.equal(await current.done, "what changed?");
  assert.equal(waits.reachable("s"), false);
});

test("a woken message shows as yours", () => {
  const content = '<task-notification></task-notification>\n<system-reminder>\nStop hook blocking error from command "Stop": The user replied from their glasses: hello\n\n</system-reminder>';
  const line = JSON.stringify({ type: "user", origin: { kind: "task-notification" }, message: { content } });
  assert.deepEqual(parseTranscript(line), [{ role: "user", text: "hello" }]);
});

test("only prompts and final answers are shown by default", () => {
  const say = (type, text, more) => ({ type, message: { content: [{ type: "text", text }] }, ...more });
  const parsed = parseTranscript(
    [
      say("user", "fix it"),
      say("assistant", "Looking first."),
      say("assistant", "Fixed."),
      say("user", "<task-notification>x</task-notification>"),
      say("user", "Stop hook feedback:\nThe user replied from their glasses: thanks", { isMeta: true }),
      say("assistant", "Welcome."),
    ]
      .map(JSON.stringify)
      .join("\n"),
  );
  assert.deepEqual(parsed.filter((m) => !m.step).map((m) => m.text), ["fix it", "Fixed.", "thanks", "Welcome."]);
});

test("desktop windows are told apart by where they run from", () => {
  const run = (dir) => `/Users/x/${dir}/claude-code/2.1.0/abc/claude.app/Contents/MacOS/claude --verbose`;
  assert.equal(windowName(run(".claude-instances/work")), "work");
  assert.equal(windowName(run("Library/Application Support/Claude")), null);
  assert.equal(windowName("claude --resume x"), null);
});

test("a pairing code works once, expires, and locks after wrong tries", () => {
  let time = 0;
  const pairing = createPairing({ now: () => time });
  let { code } = pairing.start();
  assert.equal(pairing.redeem(code), true);
  assert.equal(pairing.redeem(code), false);
  code = pairing.start().code;
  for (let i = 0; i < 5; i++) assert.equal(pairing.redeem("x"), false);
  assert.equal(pairing.redeem(code), false);
  code = pairing.start().code;
  time = 6 * 60_000;
  assert.equal(pairing.redeem(code), false);
});

test("list rows stay on one line and long text is left for the glasses to scroll", () => {
  const long = session({ name: "A very long session name ".repeat(6) });
  const rows = render({ ...initial(), sessions: [long] }).body.split("\n");
  assert.ok(rows.every((row) => measureTextWrap(row, inner).lineCount === 1));
  const text = "word ".repeat(200).trim();
  const messages = [{ role: "user", text: "first" }, { role: "assistant", text: "one" }, { role: "user", text: "second" }, { role: "assistant", text }];
  const open = { ...initial(), sessions: [long], openId: "s", messages };
  // The newest lines are on screen, and nothing is wider than the box.
  const body = render(open).body.split("\n");
  assert.ok(body.length <= 7);
  assert.ok(body.every((line) => measureTextWrap(line, inner).lineCount === 1));
  assert.ok(body.at(-1).includes("word"));
  let back = open;
  for (let i = 0; i < 60; i++) back = step(back, "up").state;
  assert.match(render(back).body, /first/);
  assert.equal(back.page, 0);
  let forward = back;
  for (let i = 0; i < 60; i++) forward = step(forward, "down").state;
  assert.equal(forward.page, null);
  assert.ok(chunks("word ".repeat(1000)).every((part) => part.length <= 1800));
});

test("terminal sessions: found by pane, typed safely, never while asking", () => {
  assert.equal(paneFor(30, new Map([[10, "%1"]]), new Map([[30, 20], [20, 10]])), "%1");
  assert.equal(paneFor(30, new Map(), new Map()), null);
  assert.equal(typable("!rm -rf /\nyes"), "rm -rf / yes");
  assert.equal(typable("  /clear"), "clear");
  const terminal = session({ terminal: true, connected: false, status: "idle" });
  assert.equal(run({ ...initial(), sessions: [terminal] }, "hold").record, "start");
  assert.equal(run({ ...initial(), sessions: [{ ...terminal, status: "waiting" }] }, "hold").record, undefined);
});

test("only an idle desktop session is moved, and opening it asks for the move", () => {
  const desktop = { entrypoint: "claude-desktop", status: "idle", terminal: false, wait: null, copies: 1 };
  assert.equal(movable(desktop), true);
  assert.equal(movable({ ...desktop, status: "busy" }), false);
  assert.equal(movable({ ...desktop, copies: 2 }), false);
  assert.equal(run({ ...initial(), sessions: [session({ terminal: true, copies: 2 })] }, "hold").record, undefined);
  assert.equal(movable({ ...desktop, entrypoint: "cli" }), false);
  assert.match(resumeCommand({ id: "abc" }, "/tmp/a'b", "/s.json"), /CLAUDE_CONFIG_DIR='\/tmp\/a'\\''b'/);
  assert.equal(run({ ...initial(), sessions: [session({ movable: true })] }, "tap").move, "s");
  assert.equal(run({ ...initial(), sessions: [session()] }, "tap").move, undefined);
});

test("recently closed desktop sessions are listed, running ones are not repeated", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "walkabout-"));
  fs.mkdirSync(path.join(root, "projects", "p"), { recursive: true });
  fs.mkdirSync(path.join(root, "store", "a"), { recursive: true });
  for (const [id, age] of [["closed", 0], ["running", 0], ["old", 10]]) {
    fs.writeFileSync(path.join(root, "projects", "p", `${id}.jsonl`), "");
    const record = { cliSessionId: id, cwd: root, title: id, lastActivityAt: Date.now() - age * 86_400_000 };
    fs.writeFileSync(path.join(root, "store", "a", `${id}.json`), JSON.stringify(record));
  }
  const options = { stores: [{ window: "work", dir: path.join(root, "store") }], list: [{ name: "default", dir: root }], records: [] };
  const found = closedSessions(new Set(["running"]), options);
  assert.deepEqual(found.map((s) => [s.id, s.account, s.status]), [["closed", "work", "closed"]]);
  fs.rmSync(root, { recursive: true });
});

test("only long-idle sessions with nothing running are closed", () => {
  const now = 10 * 3_600_000;
  const s = { entrypoint: "cli", status: "idle", wait: null, queued: false, updatedAt: now - 5 * 3_600_000 };
  assert.equal(stale(s, 4, now), true);
  assert.equal(stale(s, 0, now), false);
  assert.equal(stale({ ...s, status: "busy" }, 4, now), false);
  assert.equal(stale({ ...s, entrypoint: "claude-vscode" }, 4, now), false);
  assert.equal(stale({ ...s, updatedAt: now - 3_600_000 }, 4, now), false);
  const table = (command) => [{ pid: 2, parent: 1, command }];
  assert.equal(working(1, table("/bin/zsh -c npm run dev")), true);
  assert.equal(working(1, table("/bin/sh -c 'node' '/x/walkabout/bin/wake.mjs'")), false);
  assert.equal(working(1, table("node mcp-server.js")), false);
});
