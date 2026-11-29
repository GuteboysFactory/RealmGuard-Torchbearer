#!/bin/sh
PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
export PATH
if command -v node >/dev/null 2>&1; then
  node "$(dirname "$0")/qa-server/activate-notes.mjs"
else
  printf '%s\n' 'Install Node.js 22 or later for Foundry 13, or Node.js 24 or later for Foundry 14.'
fi
printf '%s' 'Press Enter to close. '
read -r answer
