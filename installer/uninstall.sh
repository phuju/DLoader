#!/usr/bin/env bash
# Removes the DLoader native messaging host manifests.
set -euo pipefail
HOST_NAME="com.dloader.helper"
OS="$(uname -s)"

if [[ "$OS" == "Darwin" ]]; then
  BASE="$HOME/Library/Application Support"
  DIRS=(
    "$BASE/Google/Chrome/NativeMessagingHosts"
    "$BASE/Chromium/NativeMessagingHosts"
    "$BASE/BraveSoftware/Brave-Browser/NativeMessagingHosts"
    "$BASE/Microsoft Edge/NativeMessagingHosts"
  )
else
  BASE="$HOME/.config"
  DIRS=(
    "$BASE/google-chrome/NativeMessagingHosts"
    "$BASE/chromium/NativeMessagingHosts"
    "$BASE/BraveSoftware/Brave-Browser/NativeMessagingHosts"
    "$BASE/microsoft-edge/NativeMessagingHosts"
  )
fi

for d in "${DIRS[@]}"; do
  f="$d/$HOST_NAME.json"
  if [[ -f "$f" ]]; then
    rm -f "$f"
    echo "removed $f"
  fi
done
echo "done"
