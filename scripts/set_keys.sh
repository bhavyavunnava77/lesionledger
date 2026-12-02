#!/bin/bash
# Puts the Claude and SIIM keys into .env.local (ignored by git) without showing them.
# Nothing is printed, logged or sent anywhere. Run it again to replace a key.
#
#   bash scripts/set_keys.sh
set -euo pipefail
# Every file made here is readable by this user only, from the moment it exists.
umask 077
cd "$(dirname "$0")/.."

# The copy a key file is rewritten through holds the keys too: it never outlives this script.
TMP=""
trap '[ -z "$TMP" ] || rm -f "$TMP"' EXIT
trap 'exit 130' INT TERM HUP

put() { # file, name, value
  local f="$1" n="$2" v="$3"
  touch "$f"; chmod 600 "$f"
  TMP="$f.tmp"
  grep -v "^$n=" "$f" > "$TMP" || true
  printf '%s=%s\n' "$n" "$v" >> "$TMP"
  mv "$TMP" "$f"; chmod 600 "$f"
  TMP=""
}

echo "Paste each key and press Enter. Nothing shows while you paste. Enter alone skips."
read -r -s -p "Claude API key (starts with sk-ant-): " CLAUDE; echo
read -r -s -p "SIIM hackathon key (starts with siimrsna_): " SIIM; echo
CLAUDE="$(printf '%s' "$CLAUDE" | tr -d '[:space:]')"
SIIM="$(printf '%s' "$SIIM" | tr -d '[:space:]')"

if [ -n "$CLAUDE" ]; then
  case "$CLAUDE" in sk-ant-*) ;; *) echo "That does not start with sk-ant-. Not saved."; CLAUDE="" ;; esac
fi
if [ -n "$SIIM" ]; then
  case "$SIIM" in siimrsna_*) ;; *) echo "That does not start with siimrsna_. Not saved."; SIIM="" ;; esac
fi

if [ -n "$CLAUDE" ]; then
  put .env.local ANTHROPIC_API_KEY "$CLAUDE"
  echo "Claude key saved for LesionLedger."
  if [ -d ../radmosaic ]; then
    read -r -p "Use the same Claude key for RadMosaic? [y/N] " yn
    case "$yn" in [Yy]*) put ../radmosaic/.env.local ANTHROPIC_API_KEY "$CLAUDE"; echo "Claude key saved for RadMosaic." ;; esac
  fi
fi
if [ -n "$SIIM" ]; then
  put .env.local SIIM_API_KEY "$SIIM"
  echo "SIIM key saved for LesionLedger (this computer only; never on a hosted copy)."
fi
unset CLAUDE SIIM
echo "Done. Restart the app so it reads the keys."
