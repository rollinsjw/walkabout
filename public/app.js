// One text screen, driven by swipe (up/down), tap and double tap (back).
// The phone page shows the same screen, so it works without glasses too.
import { waitForEvenAppBridge, OsEventTypeList, StartUpPageCreateResult } from "./sdk.js";
import { render, step, initial } from "./ui.js";

if (location.hash.length > 1) localStorage.setItem("token", location.hash.slice(1));
const token = localStorage.getItem("token") || "";

let state = initial();
let bridge = null;
let shown = "";

async function api(path, body) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}` },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(response.status === 401 ? "Not paired. Scan pair.png again." : `HTTP ${response.status}`);
  return response.json();
}

function draw() {
  const text = render(state);
  if (text === shown) return;
  shown = text;
  document.getElementById("screen").textContent = text;
  bridge?.textContainerUpgrade({ containerID: 1, containerName: "screen", content: text }).catch(() => {});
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
  if (result.answer) {
    await api("/api/answer", result.answer).catch((error) => (state = { ...state, error: error.message }));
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
  if (type === OsEventTypeList.SCROLL_TOP_EVENT) return "up";
  if (type === OsEventTypeList.SCROLL_BOTTOM_EVENT) return "down";
  return null;
}

async function connect() {
  if (!window.flutter_inappwebview?.callHandler) return;
  const found = await waitForEvenAppBridge();
  const result = await found.createStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [
      { xPosition: 0, yPosition: 0, width: 576, height: 288, containerID: 1, containerName: "screen", content: "walkabout", isEventCapture: 1 },
    ],
  });
  if (result !== StartUpPageCreateResult.success) return;
  bridge = found;
  shown = "";
  bridge.onEvenHubEvent((event) => {
    const key = keyFor(event);
    if (key) input(key);
  });
}

for (const button of document.querySelectorAll("button")) button.onclick = () => input(button.dataset.key);
await connect().catch(() => {});
await refresh();
setInterval(refresh, 2000);
