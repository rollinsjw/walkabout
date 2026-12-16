#!/bin/zsh
# Builds the menu bar app and installs it to ~/Applications/Walkabout.app.
# It runs the server from this checkout, so build again if you move it.
set -euo pipefail
cd "${0:A:h}"
# $0 is relative to where this was run from, so take the parent of the folder we moved into.
repo="${PWD:h}"
[[ -f "$repo/server.mjs" ]] || { echo "cannot find server.mjs in $repo" >&2; exit 1; }
node="$(command -v node)"

swift build -c release

app="$HOME/Applications/Walkabout.app"
pkill -x Walkabout 2>/dev/null || true
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp .build/release/Walkabout "$app/Contents/MacOS/Walkabout"
cat > "$app/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>io.github.walkabout.menu</string>
  <key>CFBundleName</key><string>Walkabout</string>
  <key>CFBundleExecutable</key><string>Walkabout</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleShortVersionString</key><string>0.1.0</string>
  <key>LSMinimumSystemVersion</key><string>15.0</string>
  <key>LSUIElement</key><true/>
  <key>WalkaboutRepo</key><string>$repo</string>
  <key>WalkaboutNode</key><string>$node</string>
</dict></plist>
EOF
codesign --force --sign - "$app" >/dev/null 2>&1

echo "Installed $app"
[[ "${1:-}" == "--open" ]] && open "$app" || true
