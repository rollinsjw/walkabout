// Prints the address the glasses use: the configured https one, else this computer on Tailscale.
import { execFileSync } from "node:child_process";
import { port, publicUrl } from "../lib.mjs";

function tailscale() {
  for (const bin of ["tailscale", "/Applications/Tailscale.app/Contents/MacOS/Tailscale"]) {
    try {
      return execFileSync(bin, ["ip", "-4"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim().split("\n")[0];
    } catch {}
  }
}

const address = process.env.WALKABOUT_HOST || tailscale();
const url = publicUrl() || (address && `http://${address}:${port}`);
if (!url) {
  console.error("no Tailscale address; set WALKABOUT_HOST");
  process.exit(1);
}
console.log(url);
