#!/usr/bin/env bash
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js LTS first: https://nodejs.org"; exit 1; }
npm install --omit=dev
npm install --save-dev electron@^33
echo "Done. Start with: ./start.sh"
