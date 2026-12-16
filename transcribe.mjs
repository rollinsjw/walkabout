// Turns glasses audio (16 kHz mono s16le) into text with a command of your choosing:
// "transcribe" in ~/.walkabout/config.json. It gets a WAV file on stdin and prints the words.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { home } from "./lib.mjs";

export function wav(pcm) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24);
  header.writeUInt32LE(32000, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function transcribe(pcm) {
  let command;
  try {
    command = JSON.parse(fs.readFileSync(path.join(home, "config.json"), "utf8")).transcribe;
  } catch {}
  if (!command?.length) return Promise.reject(new Error("Voice is not set up on the server."));
  return new Promise((resolve, reject) => {
    const child = spawn(command[0], command.slice(1), { stdio: ["pipe", "pipe", "ignore"], timeout: 90_000 });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.stdin.on("error", () => {});
    child.on("error", () => reject(new Error("Could not run the transcriber.")));
    child.on("close", (code) =>
      code === 0 ? resolve(text.replace(/\s+/g, " ").trim()) : reject(new Error("Transcription failed.")),
    );
    child.stdin.end(wav(pcm));
  });
}
