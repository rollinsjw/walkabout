// Screen text and navigation, with no browser or glasses code, so it can be tested.
export const width = 44;
export const height = 9;
export const replies = ["Yes, go ahead", "Continue", "No, stop there", "Where are you? Short answer."];

export const initial = () => ({ sessions: [], messages: [], openId: null, cursor: 0, page: 0, choice: null, error: null });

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

const mark = (s) =>
  s.wait ? (s.wait.kind === "approval" ? "! approve" : "> reply") : s.status === "waiting" ? "! at computer" : s.status === "busy" ? "… working" : "idle";

const open = (state) => state.sessions.find((s) => s.id === state.openId);

function options(session) {
  if (session?.wait?.kind === "approval") return ["Allow", "Deny", "Leave to computer"];
  if (session?.wait?.kind === "reply") return [...replies, "Leave to computer"];
  return [];
}

// Pages of the conversation, newest first: page 0 is the end.
function body(state) {
  const session = open(state);
  if (session?.wait?.kind === "approval") return wrap(`${session.wait.tool}:\n${session.wait.detail}`);
  return state.messages.flatMap((m) => wrap(`${m.role === "user" ? "You: " : ""}${m.text}`));
}

const room = height - 2;

export function render(state) {
  if (state.error) return wrap(state.error).join("\n");
  if (!state.openId) {
    if (!state.sessions.length) return "No open sessions.";
    const cursor = Math.min(state.cursor, state.sessions.length - 1);
    const first = Math.max(0, Math.min(cursor - 4, state.sessions.length - height));
    return state.sessions
      .slice(first, first + height)
      .map((s, i) => `${first + i === cursor ? "▶" : "  "} ${mark(s)}  ${s.account ? `${s.account}: ` : ""}${s.name}`.slice(0, width))
      .join("\n");
  }
  const session = open(state);
  if (!session) return "Session closed. Double tap.";
  const title = `${mark(session)}  ${session.name}`.slice(0, width);
  if (state.choice !== null) {
    return [title, ...options(session).map((o, i) => `${i === state.choice ? "▶" : "  "} ${o}`)].join("\n");
  }
  const lines = body(state);
  const last = Math.max(0, Math.ceil(lines.length / room) - 1);
  const end = lines.length - Math.min(state.page, last) * room;
  const hint = session.wait ? "tap to answer" : "double tap: back";
  return [title, ...lines.slice(Math.max(0, end - room), end), hint].join("\n");
}

// key is "up", "down", "tap" or "back". Returns the new state, plus an answer to send if any.
export function step(state, key) {
  const move = key === "up" ? -1 : key === "down" ? 1 : 0;
  if (!state.openId) {
    const max = Math.max(0, state.sessions.length - 1);
    const cursor = Math.max(0, Math.min(Math.min(state.cursor, max) + move, max));
    const session = state.sessions[cursor];
    if (key === "tap" && session) return { state: { ...state, cursor, openId: session.id, messages: [], page: 0, choice: null } };
    return { state: { ...state, cursor } };
  }
  const list = options(open(state));
  if (state.choice !== null && list.length) {
    if (move) return { state: { ...state, choice: Math.max(0, Math.min(state.choice + move, list.length - 1)) } };
    if (key === "back") return { state: { ...state, choice: null } };
    const picked = list[state.choice];
    const wait = open(state).wait;
    const answer =
      picked === "Leave to computer"
        ? { id: wait.id, decision: "release" }
        : wait.kind === "approval"
          ? { id: wait.id, decision: picked.toLowerCase() }
          : { id: wait.id, reply: picked };
    return { state: { ...state, choice: null, page: 0 }, answer };
  }
  if (key === "back") return { state: { ...state, openId: null, messages: [], choice: null, page: 0 } };
  // The first choice for an approval is "Leave to computer", so a double tap by accident allows nothing.
  if (key === "tap" && list.length) return { state: { ...state, choice: list.length - 1 } };
  const last = Math.max(0, Math.ceil(body(state).length / room) - 1);
  return { state: { ...state, choice: null, page: Math.max(0, Math.min(state.page - move, last)) } };
}
