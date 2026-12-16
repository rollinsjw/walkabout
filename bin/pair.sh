#!/bin/sh
# Writes pair.png: scan it from the Even App (developer mode) to open walkabout.
cd "$(dirname "$0")/.." || exit 1
url=$(node bin/url.mjs) || exit 1
token=$(cat "${WALKABOUT_HOME:-$HOME/.walkabout}/token") || exit 1
swift bin/qr.swift "$url/#$token" pair.png && chmod 600 pair.png && echo "wrote $PWD/pair.png (it contains your access token)"
