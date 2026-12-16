# walkabout

Answer your Claude Code sessions from Even Realities G2 glasses, without splitting a session in two.

A small server on your computer lists the open sessions, waiting ones first. Claude Code hooks hold a
permission request while you're watching, and a background hook wakes a finished session when you send
something, so your words go into the same live session, including one open in the Claude desktop app.

Early first version. Independent project, not affiliated with Even Realities or Anthropic.

## Run

Needs Node 20+, Tailscale on the computer and phone, and the Even App with developer mode
(sign in at hub.evenrealities.com/login, then restart the app). `pair.sh` needs Swift (macOS).

```sh
npm install --ignore-scripts
npm start
node bin/hooks.mjs add <project>/.claude/settings.local.json   # or <account>/settings.json for all
bin/pair.sh                                                    # then scan pair.png in the Even App
```

On the glasses: swipe to move, tap to open or answer, double tap to go back. Press and hold to talk;
letting go sends what you said, without a confirm step. Only your messages and
Claude's final answers are shown; the menu can show the working steps too.

## Voice

Set a command in `~/.walkabout/config.json` that reads a WAV file on stdin and prints the words:

```json
{ "transcribe": ["ssh", "my-box", "cat > /tmp/w.wav && whisper-to-stdout /tmp/w.wav"] }
```

You see the words and tap to send. A message to a working session is queued until its turn ends.
An idle session can be woken by a background hook for up to a day after its last turn, as long as the
server was running. Claude is told a wake-up is a background event and not you: fine for questions and
new tasks, but it won't count as approving anything.

## How it behaves

- Only permission requests are held, and only while the glasses app is open (seen in the last 30 seconds). Otherwise, or
  if the server is down, Claude Code behaves as usual.
- "Leave to computer" releases a held request. Finished turns are never held.
- What you send is not treated as approval of anything; approve with Allow on the permission prompt.
- Sessions without hooks still show in the list, read-only.

## Menu bar app (macOS)

`mac/build.sh --open` installs Walkabout.app. It keeps the server running from login, shows the
pairing code, and switches the hooks on per account or folder.

## Installed Even Hub app

`bin/pack.sh` builds `walkabout.ehpk` for a private beta install (`evenhub create`, then
`evenhub promote` and `evenhub testers add`). Open it and type the six-digit code from the menu bar app.

## HTTPS (recommended)

`tailscale serve --bg 5190` puts an https address in front of the server. Set it as
`"url": "https://<machine>.<tailnet>.ts.net"` in `~/.walkabout/config.json`, then pair and pack again.
The server then listens only on localhost.

## Accounts

`~/.claude` and `~/.claude-*` are found automatically. To name your own, put
`{"accounts": {"work": "~/.claude-work"}}` in `~/.walkabout/config.json`.

## Security

Anyone with the token in `~/.walkabout/token` who can reach the server can read your conversations and
approve commands. The server listens only on localhost and your Tailscale address. `pair.png` contains
the token.

## Not yet

Starting new sessions, notifications, several machines in one list.
