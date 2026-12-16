// Shared paths and the access token. State lives in ~/.walkabout (or $WALKABOUT_HOME).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const home = process.env.WALKABOUT_HOME || path.join(os.homedir(), ".walkabout");
export const port = Number(process.env.WALKABOUT_PORT || 5190);

// An https address in front of this server (for example `tailscale serve`), if one is set up:
// "url" in ~/.walkabout/config.json.
export function setting(name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8"))[name];
  } catch {
    return undefined;
  }
}

export const publicUrl = () => setting("url")?.replace(/\/+$/, "") || null;

export function token() {
  const file = path.join(home, "token");
  if (!fs.existsSync(file)) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, crypto.randomBytes(24).toString("base64url"), { mode: 0o600 });
  }
  return fs.readFileSync(file, "utf8").trim();
}
