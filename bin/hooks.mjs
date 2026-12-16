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
const script = path.join(path.dirname(fileURLToPath(import.meta.url)), "hook.mjs");
const command = `'${process.execPath}' '${script}'`;
const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
settings.hooks ||= {};
for (const event of ["PermissionRequest", "Stop"]) {
  const others = (settings.hooks[event] || []).filter((g) => !g.hooks?.some((h) => h.command === command));
  if (action === "add") others.push({ hooks: [{ type: "command", command, timeout: 3600 }] });
  if (others.length) settings.hooks[event] = others;
  else delete settings.hooks[event];
}
fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
fs.writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
console.log(`${action === "add" ? "added to" : "removed from"} ${file}`);
