// Sessions running inside tmux can be typed into, so what you say arrives as your own input,
// in the same running session you see on the computer.
import fs from "node:fs";
import { execFileSync } from "node:child_process";

export const tmuxBin = ["/opt/homebrew/bin/tmux", "/usr/local/bin/tmux", "/usr/bin/tmux"].find((p) => fs.existsSync(p)) || "tmux";
const run = (bin, args) => execFileSync(bin, args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

// The tmux pane a process is running in: walk up its parents until one is a pane's program.
export function paneFor(pid, panes, parents) {
  for (let p = pid, hops = 0; p > 1 && hops < 8; p = parents.get(p), hops++) {
    if (panes.has(p)) return panes.get(p);
  }
  return null;
}

export function findPanes(pids) {
  try {
    const panes = new Map(
      run(tmuxBin, ["list-panes", "-a", "-F", "#{pane_pid} #{pane_id}"])
        .trim()
        .split("\n")
        .map((line) => line.split(" "))
        .map(([pid, id]) => [Number(pid), id]),
    );
    const parents = new Map(
      run("/bin/ps", ["-axo", "pid=,ppid="])
        .trim()
        .split("\n")
        .map((line) => line.trim().split(/\s+/).map(Number)),
    );
    return new Map(pids.map((pid) => [pid, paneFor(pid, panes, parents)]));
  } catch {
    return new Map(); // no tmux server
  }
}

// What is safe to type into the prompt: one line, no control characters, and nothing
// that starts a shell command, slash command or memory note.
export const typable = (text) =>
  String(text || "")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/^[\s!/#&]+/, "")
    .trim();

export function type(pane, text) {
  run(tmuxBin, ["send-keys", "-t", pane, "-l", "--", text]);
  run(tmuxBin, ["send-keys", "-t", pane, "Enter"]);
}
