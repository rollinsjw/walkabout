// Screen text and navigation, with no browser or glasses code, so it can be tested.
// The screen has three parts: header, body (boxed) and footer. The glasses wrap long text
// themselves and scroll it smoothly; a swipe only reaches us at the top or bottom of it.
import { pxTruncate } from "@evenrealities/pretext";

// Pixels of text that fit across: the 576 screen less padding and border.
export const inner = 552;
const rowsShown = 7;
// The glasses take at most 2000 characters per update.
export const chunk = 1800;
// No yes/no presets: what is sent this way is not treated as your approval.
export const replies = ["Continue"];
// Typed into a terminal these are your own words, so yes and no count.
export const typedReplies = ["Continue", "Yes, go ahead", "No, stop there"];

const speak = "Speak a reply";
const leave = "Leave to computer";

export const initial = () => ({
  sessions: [],
  messages: [],
  openId: null,
  cursor: 0,
  page: null,
  mode: null, // menu, recording, transcribing or confirm
  choice: 0,
  draft: "",
  target: null, // session a recording goes to
  held: false, // recording by press and hold: letting go sends
  notice: "",
  details: false,
  error: null,
});

// Cut long text where a line or word ends.
export function chunks(text, size = chunk) {
  const parts = [];
  let rest = text;
  while (rest.length > size) {
    let at = rest.lastIndexOf("\n", size);
    if (at < size / 2) at = rest.lastIndexOf(" ", size);
    if (at < size / 2) at = size;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  parts.push(rest);
  return parts;
}

// Markdown marks are noise on the glasses.
export const plain = (text) =>
  text
    .replace(/```\w*/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\|?[\s:|-]{3,}\|?$/gm, "");

const clip = (text) => pxTruncate(text, inner);
const clamp = (n, max) => Math.max(0, Math.min(n, max));
const open = (state) => state.sessions.find((s) => s.id === state.openId);
// A terminal session is typed into, so it needs no hooks; but never while it is asking something.
const canSend = (s) =>
  s?.terminal
    ? !s.wait && s.status !== "waiting" && !(s.copies > 1)
    : Boolean(s?.connected && (s.wait || s.status === "busy" || (s.status === "idle" && s.reachable)));

const groups = ["NEEDS YOU", "WORKING", "IDLE"];
const group = (s) => (s.wait || s.status === "waiting" ? 0 : s.status === "busy" ? 1 : 2);
const ordered = (state) => [...state.sessions].sort((a, b) => group(a) - group(b));

function tag(s) {
  if (s.wait) return "APPROVE ";
  if (s.copies > 1) return "TWICE ";
  return s.status === "waiting" ? "AT DESK " : "";
}

export function options(state) {
  const session = open(state);
  if (!session) return [];
  const list = [];
  if (session.wait?.kind === "approval") list.push("Allow", "Deny", leave);
  else if (canSend(session)) {
    list.push(speak, ...(session.terminal ? typedReplies : replies));
  }
  list.push(state.details ? "Hide working steps" : "Show working steps");
  return list;
}

function listView(state) {
  const list = ordered(state);
  const need = list.filter((s) => group(s) === 0).length;
  const header = `walkabout   ${need ? `${need} need you` : "nothing waiting"}`;
  if (!list.length) return { header, body: "No open sessions.", footer: "" };
  const cursor = clamp(state.cursor, list.length - 1);
  const rows = [];
  let selected = 0;
  list.forEach((s, i) => {
    if (i === 0 || group(s) !== group(list[i - 1])) rows.push(`── ${groups[group(s)]} ──`);
    if (i === cursor) selected = rows.length;
    rows.push(clip(`${i === cursor ? "▶" : "  "} ${tag(s)}${s.account} · ${s.name}`));
  });
  const first = clamp(selected - 3, Math.max(0, rows.length - rowsShown));
  const footer = state.notice || "tap: open    hold: talk";
  return { header, body: rows.slice(first, first + rowsShown).join("\n"), footer };
}

// One page per turn (your message and what came back), so swiping past the top goes back a turn.
// Returns the pages and where the newest turn starts.
export function pages(state) {
  const session = open(state);
  if (session?.wait?.kind === "approval") return { all: chunks(`Run ${session.wait.tool}?\n${session.wait.detail}`), newest: 0 };
  const turns = [];
  for (const m of state.messages) {
    if (!state.details && m.step) continue;
    if (m.role === "user" || !turns.length) turns.push([]);
    turns.at(-1).push(`── ${m.role === "user" ? "You" : "Claude"} ──\n${plain(m.text).trim()}`);
  }
  const all = [];
  let newest = 0;
  for (const turn of turns) {
    newest = all.length;
    all.push(...chunks(turn.join("\n")));
  }
  return { all, newest };
}

// state.page is null while following the newest turn.
const at = (state, { all, newest }) => (state.page === null ? newest : clamp(state.page, all.length - 1));

function status(session) {
  if (session.copies > 1) return "OPEN TWICE: close one copy";
  if (session.wait?.kind === "approval") return "needs approval    tap: answer";
  if (session.terminal && canSend(session)) return "terminal    hold: talk, as you";
  if (!session.connected) return "read only (not connected)";
  if (session.queued) return "message queued for when it finishes";
  if (session.status === "busy") return "working    tap: queue a message";
  if (session.status === "waiting") return "answer this one at the computer";
  return session.reachable ? "idle    hold: ask (can't approve)" : "idle: send after its next turn";
}

export function render(state) {
  if (state.error) return { header: "walkabout", body: state.error, footer: "" };
  if (state.mode === "recording") {
    const name = state.sessions.find((s) => s.id === state.target)?.name || "";
    const footer = state.held ? "let go to send" : "tap: stop    double tap: cancel";
    return { header: "● RECORDING", body: `To: ${name}\nSpeak now.`, footer };
  }
  if (state.mode === "transcribing") return { header: "walkabout", body: "Transcribing…", footer: "double tap: cancel" };
  if (!state.openId) return listView(state);
  const session = open(state);
  if (!session) return { header: "walkabout", body: "Session closed.", footer: "double tap: back" };
  const header = clip(`${session.account} · ${session.name}`);
  if (state.mode === "confirm") {
    return { header: "You said:", body: chunks(state.draft)[0], footer: "tap: send    double tap: discard" };
  }
  if (state.mode === "menu") {
    const list = options(state);
    const body = list.map((o, i) => `${i === state.choice ? "▶" : "  "} ${o}`).join("\n");
    return { header, body, footer: "tap: choose    double tap: back" };
  }
  const shown = pages(state);
  return { header, body: shown.all[at(state, shown)] || "", footer: state.notice || status(session) };
}

// key is "up", "down", "tap" or "back". Returns the new state, plus what to do:
// answer (an approval), say (a message) or record ("start", "stop" or "cancel").
export function step(state, key) {
  const move = key === "up" ? -1 : key === "down" ? 1 : 0;
  const to = (changes, extra) => ({ state: { ...state, notice: "", ...changes }, ...extra });

  if (key === "release") {
    return state.mode === "recording" && state.held ? to({ mode: "transcribing" }, { record: "stop" }) : { state };
  }
  if (key === "hold") {
    if (state.mode && state.mode !== "menu") return { state };
    const list = ordered(state);
    const session = state.openId ? open(state) : list[clamp(state.cursor, list.length - 1)];
    if (!canSend(session)) return to({ mode: null, notice: "can't send to this one yet" });
    return to({ mode: "recording", held: true, target: session.id }, { record: "start" });
  }
  if (state.mode === "recording") {
    if (state.held && key === "tap") return { state };
    if (key === "tap") return to({ mode: "transcribing" }, { record: "stop" });
    if (key === "back") return to({ mode: null }, { record: "cancel" });
    return to({});
  }
  if (state.mode === "transcribing") return key === "back" ? to({ mode: null }, { record: "cancel" }) : to({});

  if (!state.openId) {
    const list = ordered(state);
    const cursor = clamp(clamp(state.cursor, list.length - 1) + move, list.length - 1);
    if (key === "tap" && list[cursor]) {
      const picked = list[cursor];
      const opened = { cursor, openId: picked.id, messages: [], page: null, mode: null };
      // Opening an idle desktop session moves it to a terminal, where you can talk to it as you.
      return picked.movable ? to({ ...opened, notice: "moving to Terminal…" }, { move: picked.id }) : to(opened);
    }
    return to({ cursor });
  }
  const session = open(state);
  if (state.mode === "confirm") {
    if (key === "tap") return to({ mode: null, page: null, draft: "" }, { say: { sessionId: state.target, text: state.draft } });
    if (key === "back") return to({ mode: null, draft: "" });
    return to({});
  }
  if (state.mode === "menu") {
    const list = options(state);
    if (move) return to({ choice: clamp(state.choice + move, list.length - 1) });
    if (key === "back") return to({ mode: null });
    const picked = list[clamp(state.choice, list.length - 1)];
    const done = { mode: null, page: null };
    if (picked === speak) return to({ mode: "recording", held: false, target: session.id }, { record: "start" });
    if (picked?.endsWith("working steps")) return to({ ...done, details: !state.details });
    if (picked === leave) return to(done, { answer: { id: session.wait.id, decision: "release" } });
    if (picked === "Allow" || picked === "Deny") return to(done, { answer: { id: session.wait.id, decision: picked.toLowerCase() } });
    return to(done, { say: { sessionId: session.id, text: picked } });
  }
  if (key === "back") return to({ openId: null, messages: [], page: null });
  if (key === "tap" && session) {
    // Start on a harmless choice, so a quick double tap allows nothing.
    const choice = session.wait?.kind === "approval" ? 2 : 0;
    return to({ mode: "menu", choice });
  }
  if (!move) return to({});
  const shown = pages(state);
  const next = clamp(at(state, shown) + move, shown.all.length - 1);
  return to({ page: next === shown.newest ? null : next });
}
