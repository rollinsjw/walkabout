#!/usr/bin/env node
// Claude Code Stop hook with "asyncRewake": waits in the background while the session is idle.
// Exit code 2 wakes the session with what is on stderr. Claude is told such a message is a
// background event, not the user, so it does not count as approving anything.
import http from "node:http";
import { port, token } from "../lib.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;

// Claude Code is gone: stop waiting.
setInterval(() => process.ppid === 1 && process.exit(0), 30_000);

function ask() {
  return new Promise((resolve) => {
    const request = http.request(
      { host: "127.0.0.1", port, method: "POST", path: "/wake", headers: { Authorization: `Bearer ${token()}` } },
      (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode, body }));
        response.on("error", () => resolve({}));
      },
    );
    request.on("error", () => resolve({}));
    request.end(input);
  });
}

for (;;) {
  const { status, body } = await ask();
  if (status === 200) {
    process.stderr.write(`The user replied from their glasses: ${JSON.parse(body).text}`);
    process.exit(2);
  }
  if (status) process.exit(0); // replaced by a newer wait, or refused
  await new Promise((resolve) => setTimeout(resolve, 10_000)); // server down: try again
}
