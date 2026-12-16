// One text screen, driven by swipe (up/down), tap and double tap (back).
// The phone page shows the same screen, so it works without glasses too.
import { waitForEvenAppBridge, AudioInputSource, OsEventTypeList, StartUpPageCreateResult } from "./sdk.js";
import { render, step, initial } from "./ui.js";

// Served by walkabout: the pairing link is this page's own address. Installed as an app: the person
// pastes the link once, since the package must not contain the token.
let server = "";
let token = "";

function pair(link) {
  const url = new URL(link.trim());
  if (!url.hash) throw new Error("That is not a pairing link.");
  server = url.origin === location.origin ? "" : url.origin;
  token = url.hash.slice(1);
}

let state = initial();
let bridge = null;
let shown = {};
let recorder = null;
let job = 0;

// The three containers on the glasses; only the body takes input.
const parts = [
  { containerName: "header", containerID: 1, xPosition: 0, yPosition: 0, width: 576, height: 40, paddingLength: 6 },
  { containerName: "body", containerID: 2, xPosition: 0, yPosition: 42, width: 576, height: 208, paddingLength: 8, borderWidth: 1, borderColor: 8, borderRadius: 8, isEventCapture: 1 },
  { containerName: "footer", containerID: 3, xPosition: 0, yPosition: 252, width: 576, height: 36, paddingLength: 4, textColor: 2 },
];

async function api(path, body, timeout = 8000) {
  const raw = body instanceof Uint8Array;
  if (!token) throw new Error("Paste the pairing link on your phone.");
  const response = await fetch(server + path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}` },
    body: body && (raw ? body : JSON.stringify(body)),
    signal: AbortSignal.timeout(timeout),
  });
  if (response.status === 401) throw new Error("Not paired. Use the link from the Mac.");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function draw() {
  const screen = render(state);
  for (const { containerID, containerName } of parts) {
    const content = screen[containerName] || " ";
    if (shown[containerName] === content) continue;
    shown[containerName] = content;
    document.getElementById(containerName).textContent = content;
    bridge?.textContainerUpgrade({ containerID, containerName, content }).catch(() => {});
  }
}

const notice = (text) => {
  state = { ...state, mode: null, notice: text };
  draw();
};

async function startRecording() {
  if (!bridge) return notice("voice needs the glasses");
  const mine = ++job;
  const chunks = [];
  let size = 0;
  const unsubscribe = bridge.onEvenHubEvent((event) => {
    const pcm = event.audioEvent?.audioPcm;
    if (!pcm) return;
    chunks.push(pcm);
    size += pcm.length;
  });
  // 60 seconds at most.
  const limit = setTimeout(() => input(state.held ? "release" : "tap"), 60_000);
  recorder = async () => {
    recorder = null;
    clearTimeout(limit);
    await bridge.audioControl(false).catch(() => {});
    unsubscribe();
    const audio = new Uint8Array(size);
    let at = 0;
    for (const chunk of chunks) {
      audio.set(chunk, at);
      at += chunk.length;
    }
    return { mine, audio };
  };
  const opened = await bridge.audioControl(true, AudioInputSource.Glasses).catch(() => false);
  // Let go before the microphone finished opening: close it again.
  if (opened === true && !recorder) await bridge.audioControl(false).catch(() => {});
  if (opened !== true && mine === job) {
    await recorder?.();
    notice("could not open the microphone");
  }
}

async function finishRecording() {
  const result = await recorder?.();
  if (!result || result.mine !== job) return;
  try {
    // Under half a second is an accidental press.
    if (result.audio.length < 16_000) throw new Error("too short, nothing sent");
    const { text } = await api("/api/transcribe", result.audio, 100_000);
    if (result.mine !== job) return;
    if (!text) throw new Error("no words heard");
    if (!state.held) {
      state = { ...state, mode: "confirm", draft: text };
      return draw();
    }
    const sent = await api("/api/say", { sessionId: state.target, text });
    notice(`${sent.result === "queued" ? "queued" : "sent"}: ${text}`.slice(0, 40));
  } catch (error) {
    if (result.mine === job) notice(error.message);
  }
}

let loading = false;
async function refresh() {
  if (loading) return;
  loading = true;
  try {
    const { sessions } = await api("/api/sessions");
    const id = state.openId;
    const messages = id ? (await api(`/api/sessions/${id}`)).messages : [];
    // The view may have changed while loading.
    state = { ...state, sessions, messages: state.openId === id ? messages : [], error: null };
  } catch (error) {
    state = { ...state, error: error.message };
  }
  loading = false;
  draw();
}

async function input(key) {
  const result = step(state, key);
  state = result.state;
  draw();
  if (result.record === "start") startRecording();
  if (result.record === "stop") finishRecording();
  if (result.record === "cancel") {
    job += 1;
    recorder?.();
  }
  try {
    if (result.answer) await api("/api/answer", result.answer);
    if (result.move) {
      await api("/api/move", { sessionId: result.move }, 20_000);
      notice("moved to Terminal");
    }
    if (result.say) {
      const { result: sent } = await api("/api/say", result.say);
      notice(sent === "queued" ? "queued for when it finishes" : "sent");
    }
  } catch (error) {
    notice(error.message);
  }
  refresh();
}

function keyFor(event) {
  const data = event.textEvent || event.sysEvent;
  if (!data) return null;
  // A tap arrives with no eventType.
  const type = data.eventType ?? OsEventTypeList.CLICK_EVENT;
  if (type === OsEventTypeList.CLICK_EVENT) return "tap";
  if (type === OsEventTypeList.DOUBLE_CLICK_EVENT) return "back";
  if (type === OsEventTypeList.LONG_PRESS_EVENT) return "hold";
  if (type === OsEventTypeList.LONG_PRESS_RELEASE_EVENT) return "release";
  if (type === OsEventTypeList.SCROLL_TOP_EVENT) return "up";
  if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) return "down";
  return null;
}

async function connect() {
  if (!window.flutter_inappwebview?.callHandler) return;
  const found = await waitForEvenAppBridge();
  const result = await found.createStartUpPageContainer({
    containerTotalNum: parts.length,
    textObject: parts.map((part) => ({ isEventCapture: 0, ...part, content: " " })),
  });
  if (result !== StartUpPageCreateResult.success) return;
  bridge = found;
  shown = {};
  bridge.onEvenHubEvent((event) => {
    const key = keyFor(event);
    if (key) input(key);
  });
}

// The Even App keeps its own storage; a browser uses localStorage.
async function savedLink() {
  return (await bridge?.getLocalStorage("pairing").catch(() => "")) || localStorage.getItem("pairing") || "";
}

async function keepLink(link) {
  localStorage.setItem("pairing", link);
  await bridge?.setLocalStorage("pairing", link).catch(() => {});
}

const form = document.getElementById("pair");
async function usePairing(link) {
  try {
    pair(link);
  } catch {
    return notice("that is not a pairing link");
  }
  await keepLink(link.trim());
  form.hidden = true;
  state = { ...state, error: null, notice: "" };
  refresh();
}

const say = (text) => (document.getElementById("status").textContent = text);

// The installed app knows the computer's address, so a short code is enough to get the token.
async function useCode() {
  const base = window.WALKABOUT_URL || location.origin;
  say("Pairing…");
  try {
    const response = await fetch(`${base}/pair`, {
      method: "POST",
      body: JSON.stringify({ code: document.getElementById("code").value }),
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    say("");
    await usePairing(`${base}/#${data.token}`);
  } catch (error) {
    say(error.message === "wrong or expired code" ? "Wrong or expired code." : `Could not reach your computer: ${error.message}`);
  }
}
document.getElementById("use-code").onclick = useCode;

form.onsubmit = (event) => {
  event.preventDefault();
  if (!form.elements.link.value) return useCode();
  usePairing(form.elements.link.value);
  form.elements.link.value = "";
};

for (const button of document.querySelectorAll("button[data-key]")) button.onclick = () => input(button.dataset.key);
await connect().catch(() => {});
try {
  if (location.hash.length > 1) {
    pair(location.href);
    await keepLink(location.href);
  } else pair(await savedLink());
} catch {
  form.hidden = false;
}
await refresh();
setInterval(refresh, 2000);
