#!/usr/bin/env node
// Adds or removes the walkabout hooks in a settings file.
//   node bin/hooks.mjs add <settings.json>
//   node bin/hooks.mjs remove <settings.json>
// Use <project>/.claude/settings.local.json for one project, or <account>/settings.json for all.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [action, file] = process.argv.slice(2);
if (!["add", "remove"].includes(action) || !file) {
  console.error("usage: node bin/hooks.mjs add|remove <settings.json>");
  process.exit(1);
}
const bin = path.dirname(fileURLToPath(import.meta.url));
const run = (name) => `'${process.execPath}' '${path.join(bin, name)}'`;
const held = { type: "command", command: run("hook.mjs"), timeout: 3600 };
// Waits in the background so an idle session can still be reached, for up to a day.
const wake = { type: "command", command: run("wake.mjs"), asyncRewake: true, timeout: 86400 };
const wanted = { PermissionRequest: [held], Stop: [held, wake] };
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
settings.hooks ||= {};
for (const [event, hooks] of Object.entries(wanted)) {
  const ours = new Set(hooks.map((h) => h.command));
  const others = (settings.hooks[event] || []).filter((g) => !g.hooks?.some((h) => ours.has(h.command)));
  if (action === "add") others.push(...hooks.map((hook) => ({ hooks: [hook] })));
  if (others.length) settings.hooks[event] = others;
  else delete settings.hooks[event];
}
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
console.log(`${action === "add" ? "added to" : "removed from"} ${file}`);
