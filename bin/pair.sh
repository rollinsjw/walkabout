#!/bin/sh
# Writes pair.png: scan it from the Even App (developer mode) to open walkabout.
cd "$(dirname "$0")/.." || exit 1
addr=${WALKABOUT_HOST:-$(tailscale ip -4 2>/dev/null || /Applications/Tailscale.app/Contents/MacOS/Tailscale ip -4)}
[ -n "$addr" ] || { echo "no Tailscale address; set WALKABOUT_HOST" >&2; exit 1; }
token=$(cat "${WALKABOUT_HOME:-$HOME/.walkabout}/token") || exit 1
swift bin/qr.swift "http://$addr:${WALKABOUT_PORT:-5190}/#$token" pair.png && chmod 600 pair.png && echo "wrote $PWD/pair.png (it contains your access token)"
