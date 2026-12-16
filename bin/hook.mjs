#!/usr/bin/env node
// Claude Code hook. Passes the event to the server and prints its answer.
// If the server is down or nobody is watching, prints nothing: the session behaves as usual.
import http from "node:http";
import { port, token } from "../lib.mjs";

let input = "";
for await (const chunk of process.stdin) input += chunk;

const request = http.request(
  { host: "127.0.0.1", port, method: "POST", path: "/hook", headers: { Authorization: `Bearer ${token()}` } },
  (response) => {
    let body = "";
    response.on("data", (chunk) => (body += chunk));
    response.on("end", () => {
      if (response.statusCode === 200) process.stdout.write(body);
    });
  },
);
request.on("error", () => {});
request.end(input);
