// Screen text and navigation, with no browser or glasses code, so it can be tested.
// The screen has three parts: header, body (boxed) and footer.
export const width = 42;
export const height = 7;
export const replies = ["Yes, go ahead", "Continue", "No, stop there"];

const speak = "Speak a reply";
const leave = "Leave to computer";

export const initial = () => ({
  sessions: [],
  messages: [],
  openId: null,
  cursor: 0,
  page: 0,
  mode: null, // menu, recording, transcribing or confirm
  choice: 0,
  draft: "",
  target: null, // session a recording goes to
  held: false, // recording by press and hold: letting go sends
  notice: "",
  details: false,
  error: null,
});

export function wrap(text, columns = width) {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      while (word.length > columns) {
        if (line) lines.push(line);
        lines.push(word.slice(0, columns));
        word = word.slice(columns);
        line = "";
      }
      if (!line) line = word;
      else if (line.length + 1 + word.length <= columns) line += ` ${word}`;
      else {
        lines.push(line);
        line = word;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

// Markdown marks are noise on the glasses.
export const plain = (text) =>
  text
    .replace(/```\w*/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/^#+\s*/gm, "")
    .replace(/^\|?[\s:|-]{3,}\|?$/gm, "");

const clip = (text) => (text.length > width ? `${text.slice(0, width - 1)}…` : text);
const clamp = (n, max) => Math.max(0, Math.min(n, max));
const open = (state) => state.sessions.find((s) => s.id === state.openId);
const canSend = (s) => Boolean(s?.connected && (s.wait || s.status === "busy" || (s.status === "idle" && s.reachable)));

const groups = ["NEEDS YOU", "WORKING", "IDLE"];
const group = (s) => (s.wait || s.status === "waiting" ? 0 : s.status === "busy" ? 1 : 2);
const ordered = (state) => [...state.sessions].sort((a, b) => group(a) - group(b));

function tag(s) {
  if (s.wait) return s.wait.kind === "approval" ? "APPROVE " : "REPLY ";
  return s.status === "waiting" ? "AT DESK " : "";
}

export function options(state) {
  const session = open(state);
  if (!session) return [];
  const list = [];
  if (session.wait?.kind === "approval") list.push("Allow", "Deny", leave);
  else if (canSend(session)) {
    // A woken idle session is told the message is not from you, so a "go ahead" would not count.
    list.push(speak, ...(session.status === "idle" && !session.wait ? [] : replies));
    if (session.wait) list.push(leave);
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
  const first = clamp(selected - 3, Math.max(0, rows.length - height));
  const footer = state.notice || "tap: open    hold: talk";
  return { header, body: rows.slice(first, first + height).join("\n"), footer };
}

function lines(state) {
  const session = open(state);
  if (session?.wait?.kind === "approval") return wrap(`Run ${session.wait.tool}?\n${session.wait.detail}`);
  const shown = state.messages.filter((m) => state.details || !m.step);
  return shown.flatMap((m) => [`── ${m.role === "user" ? "You" : "Claude"} ──`, ...wrap(plain(m.text))]);
}

const lastPage = (all) => Math.max(0, Math.ceil(all.length / height) - 1);

function status(session) {
  if (session.wait?.kind === "approval") return "needs approval    tap: answer";
  if (!session.connected) return "read only (not connected)";
  if (session.queued) return "message queued for when it finishes";
  if (session.wait) return "waiting for you    tap: reply";
  if (session.status === "busy") return "working    tap: queue a message";
  if (session.status === "waiting") return "answer this one at the computer";
  return session.reachable ? "idle    hold: ask (can't approve)" : "idle: send after its next turn";
}

export function render(state) {
  if (state.error) return { header: "walkabout", body: wrap(state.error).join("\n"), footer: "" };
  if (state.mode === "recording") {
    const name = state.sessions.find((s) => s.id === state.target)?.name || "";
    const footer = state.held ? "let go to send" : "tap: stop    double tap: cancel";
    return { header: "● RECORDING", body: wrap(`To: ${name}\nSpeak now.`).join("\n"), footer };
  }
  if (state.mode === "transcribing") return { header: "walkabout", body: "Transcribing…", footer: "double tap: cancel" };
  if (!state.openId) return listView(state);
  const session = open(state);
  if (!session) return { header: "walkabout", body: "Session closed.", footer: "double tap: back" };
  const header = clip(`${session.account} · ${session.name}`);
  if (state.mode === "confirm") {
    const all = wrap(state.draft);
    const first = Math.min(state.page, lastPage(all)) * height;
    return { header: "You said:", body: all.slice(first, first + height).join("\n"), footer: "tap: send    double tap: discard" };
  }
  if (state.mode === "menu") {
    const list = options(state);
    const body = list.map((o, i) => `${i === state.choice ? "▶" : "  "} ${o}`).join("\n");
    return { header, body, footer: "tap: choose    double tap: back" };
  }
  const all = lines(state);
  const end = all.length - Math.min(state.page, lastPage(all)) * height;
  return { header, body: all.slice(Math.max(0, end - height), end).join("\n"), footer: state.notice || status(session) };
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
    if (key === "tap" && list[cursor]) return to({ cursor, openId: list[cursor].id, messages: [], page: 0, mode: null });
    return to({ cursor });
  }
  const session = open(state);
  if (state.mode === "confirm") {
    if (key === "tap") return to({ mode: null, page: 0, draft: "" }, { say: { sessionId: state.target, text: state.draft } });
    if (key === "back") return to({ mode: null, page: 0, draft: "" });
    return to({ page: clamp(state.page + move, lastPage(wrap(state.draft))) });
  }
  if (state.mode === "menu") {
    const list = options(state);
    if (move) return to({ choice: clamp(state.choice + move, list.length - 1) });
    if (key === "back") return to({ mode: null });
    const picked = list[clamp(state.choice, list.length - 1)];
    const done = { mode: null, page: 0 };
    if (picked === speak) return to({ mode: "recording", held: false, target: session.id, page: 0 }, { record: "start" });
    if (picked?.endsWith("working steps")) return to({ ...done, details: !state.details });
    if (picked === leave) return to(done, { answer: { id: session.wait.id, decision: "release" } });
    if (picked === "Allow" || picked === "Deny") return to(done, { answer: { id: session.wait.id, decision: picked.toLowerCase() } });
    return to(done, { say: { sessionId: session.id, text: picked } });
  }
  if (key === "back") return to({ openId: null, messages: [], page: 0 });
  if (key === "tap" && session) {
    // Start on a harmless choice, so a quick double tap allows nothing.
    const choice = session.wait?.kind === "approval" ? 2 : 0;
    return to({ mode: "menu", choice });
  }
  return to({ page: clamp(state.page - move, lastPage(lines(state))) });
}
