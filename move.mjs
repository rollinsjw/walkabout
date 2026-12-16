// Moves an idle desktop app session into tmux: the desktop's process is stopped first (a closed
// session has none), then the same conversation is resumed, so only one copy is running.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { home } from "./lib.mjs";
import { tmuxBin } from "./terminal.mjs";

const hook = fileURLToPath(new URL("./bin/hook.mjs", import.meta.url));
const quote = (text) => `'${String(text).replaceAll("'", `'\\''`)}'`;

// Only a session doing nothing: stopping a busy one would lose its work.
export const movable = (s) =>
  s.entrypoint === "claude-desktop" && (s.status === "idle" || s.status === "closed") && !s.terminal && !s.wait && s.copies < 2;

// Approvals from the glasses for this session only, without changing the folder's settings.
function settingsFile() {
  const file = path.join(home, "terminal-settings.json");
  const command = `${quote(process.execPath)} ${quote(hook)}`;
  const settings = { hooks: { PermissionRequest: [{ hooks: [{ type: "command", command, timeout: 3600 }] }] } };
  fs.writeFileSync(file, JSON.stringify(settings), { mode: 0o600 });
  return file;
}

export function resumeCommand(session, accountDir, settings) {
  const account =
    accountDir === path.join(os.homedir(), ".claude") ? "unset CLAUDE_CONFIG_DIR" : `export CLAUDE_CONFIG_DIR=${quote(accountDir)}`;
  return `${account}; exec claude --resume ${quote(session.id)} --settings ${quote(settings)}`;
}

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export async function moveToTerminal(session, accountDir) {
  const command = resumeCommand(session, accountDir, settingsFile());
  const name = `walkabout-${session.id.slice(0, 8)}`;
  // Fail before stopping anything if tmux cannot be run.
  execFileSync(tmuxBin, ["-V"], { stdio: "ignore" });
  if (session.pid) process.kill(session.pid, "SIGTERM");
  for (let i = 0; session.pid && alive(session.pid); i++) {
    if (i > 50) throw new Error("the desktop copy did not stop");
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  // A login shell, so Claude Code gets the same PATH as in a terminal.
  execFileSync(tmuxBin, ["-u", "new-session", "-d", "-s", name, "-x", "120", "-y", "40", "-c", session.cwd, `/bin/zsh -ilc ${quote(command)}`], {
    env: { ...process.env, LANG: process.env.LANG || "en_US.UTF-8" },
    stdio: "ignore",
  });
  return name;
}
