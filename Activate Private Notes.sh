#!/bin/sh
if [ ! -t 0 ]; then
  activator="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"
  for terminal in x-terminal-emulator gnome-terminal konsole xterm; do
    command -v "$terminal" >/dev/null 2>&1 || continue
    case "$terminal" in
      gnome-terminal) exec "$terminal" -- sh "$activator" ;;
      *) exec "$terminal" -e sh "$activator" ;;
    esac
  done
  exit 1
fi
if command -v node >/dev/null 2>&1; then
  node "$(dirname "$0")/qa-server/activate-notes.mjs"
else
  printf '%s\n' 'Install Node.js 22 or later for Foundry 13, or Node.js 24 or later for Foundry 14.'
fi
printf '%s' 'Press Enter to close. '
read -r answer
