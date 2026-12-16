# walkabout

Answer your Claude Code sessions from Even Realities G2 glasses, without splitting a session in two.

A small server on your computer lists the open sessions, waiting ones first. Claude Code hooks hold a
permission request or the end of a turn while you're watching, so your answer goes into the same live
session, including one open in the Claude desktop app.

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

On the glasses: swipe to move, tap to open or answer, double tap to go back.

## How it behaves

- Hooks only hold a session while the glasses app is open (seen in the last 30 seconds). Otherwise, or
  if the server is down, Claude Code behaves as usual.
- While a session is held, it looks busy on the computer. "Leave to computer" releases it.
- Replies are preset phrases for now.
- Sessions without hooks still show in the list, read-only.

## Accounts

`~/.claude` and `~/.claude-*` are found automatically. To name your own, put
`{"accounts": {"work": "~/.claude-work"}}` in `~/.walkabout/config.json`.

## Security

Anyone with the token in `~/.walkabout/token` who can reach the server can read your conversations and
approve commands. The server listens only on localhost and your Tailscale address. `pair.png` contains
the token.

## Not yet

Voice, starting new sessions, notifications, several machines in one list, packaged Even Hub build.
