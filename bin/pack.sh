#!/bin/sh
# Builds walkabout.ehpk, an Even Hub package for your own private install.
# Needs the evenhub CLI. The package names your computer's address, and never your token.
cd "$(dirname "$0")/.." || exit 1
url=$(node bin/url.mjs) || exit 1
id=${WALKABOUT_PACKAGE_ID:-io.walkabout.g2}
version=$(node -p 'require("./package.json").version')
rm -rf dist && mkdir -p dist
cp public/index.html public/app.js public/ui.js node_modules/@evenrealities/even_hub_sdk/dist/index.js dist/
mv dist/index.js dist/sdk.js
cp node_modules/@evenrealities/pretext/dist/font_measure.js dist/pretext.js
printf 'window.WALKABOUT_URL = "%s";\n' "$url" > dist/config.js
cat > app.json <<EOF
{
  "package_id": "$id",
  "edition": "202601",
  "name": "walkabout",
  "version": "$version",
  "min_app_version": "2.2.10",
  "min_sdk_version": "0.0.16",
  "entrypoint": "index.html",
  "permissions": [
    { "name": "network", "desc": "Talks to the walkabout server on your own computer.", "whitelist": ["$url"] },
    { "name": "g2-microphone", "desc": "Records your spoken replies." }
  ],
  "supported_languages": ["en"]
}
EOF
evenhub pack app.json dist -o walkabout.ehpk "$@"
