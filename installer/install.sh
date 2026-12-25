#!/usr/bin/env bash
#
# Registers the DLoader native messaging host with Chrome / Chromium / Brave / Edge
# on macOS and Linux.
#
# Usage:
#   ./install.sh [EXTENSION_ID] [--browser chrome|chromium|brave|edge] [--all]
#
# EXTENSION_ID is optional — it defaults to the ID pinned by the manifest "key"
# (see scripts/make-key.mjs). Pass one only if you changed the key or loaded the
# extension without it (the ID is shown on chrome://extensions with Developer
# mode on).

set -euo pipefail

# Keep in sync with the "key" in extension/manifest.json.
DEFAULT_EXT_ID="hhhjnpkljgcceidnhcoedhjmopocbhcf"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
HELPER_ENTRY="$REPO_ROOT/helper/src/index.js"
WRAPPER="$REPO_ROOT/helper/dloader-helper"
HOST_NAME="com.dloader.helper"
TEMPLATE="$REPO_ROOT/installer/com.dloader.helper.template.json"

EXT_ID="$DEFAULT_EXT_ID"
if [[ $# -gt 0 && "$1" != --* ]]; then
  EXT_ID="$1"
  shift
fi

BROWSERS=()
while [[ $# -gt 0 ]]; do
  case "$1" in
    --browser) BROWSERS+=("$2"); shift 2 ;;
    --all) BROWSERS=(chrome chromium brave edge); shift ;;
    *) echo "unknown arg: $1" >&2; exit 1 ;;
  esac
done
[[ ${#BROWSERS[@]} -eq 0 ]] && BROWSERS=(chrome)

command -v node >/dev/null || { echo "error: node not found on PATH — install Node.js 18+ from https://nodejs.org" >&2; exit 1; }
[[ -f "$HELPER_ENTRY" ]] || { echo "error: helper not found at $HELPER_ENTRY" >&2; exit 1; }

# yt-dlp / ffmpeg are needed at download time, not now — warn but continue.
missing=()
command -v yt-dlp >/dev/null || missing+=("yt-dlp")
command -v ffmpeg >/dev/null || missing+=("ffmpeg")
command -v deno >/dev/null || missing+=("deno")
if [[ ${#missing[@]} -gt 0 ]]; then
  echo "warning: ${missing[*]} not found on PATH — some or all downloads will fail until installed." >&2
  case "$(uname -s)" in
    Darwin) echo "  brew install ${missing[*]}" >&2 ;;
    Linux)  echo "  sudo apt install ${missing[*]}   # or your distro's package manager" >&2
            echo "  deno: https://docs.deno.com/runtime/getting_started/installation/" >&2 ;;
  esac
  echo "  yt-dlp: https://github.com/yt-dlp/yt-dlp#installation" >&2
  echo >&2
fi

echo "Using extension ID: $EXT_ID"

# 1. executable wrapper that Chrome will spawn
# Chrome starts it with a minimal PATH, so record where the tools are right now.
TOOL_PATH=""
for t in yt-dlp ffmpeg deno; do
  p="$(command -v "$t")" && TOOL_PATH="$TOOL_PATH${TOOL_PATH:+:}$(dirname "$p")"
done
{
  echo '#!/usr/bin/env bash'
  [[ -n "$TOOL_PATH" ]] && printf 'export PATH=%q:"$PATH"\n' "$TOOL_PATH"
  printf 'exec %q %q "$@"\n' "$(command -v node)" "$HELPER_ENTRY"
} > "$WRAPPER"
chmod +x "$WRAPPER"
echo "wrote wrapper: $WRAPPER"

# 2. host manifest per browser
OS="$(uname -s)"
host_dir_for() {
  local b="$1"
  if [[ "$OS" == "Darwin" ]]; then
    case "$b" in
      chrome)   echo "$HOME/Library/Application Support/Google/Chrome/NativeMessagingHosts" ;;
      chromium) echo "$HOME/Library/Application Support/Chromium/NativeMessagingHosts" ;;
      brave)    echo "$HOME/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts" ;;
      edge)     echo "$HOME/Library/Application Support/Microsoft Edge/NativeMessagingHosts" ;;
    esac
  else
    case "$b" in
      chrome)   echo "$HOME/.config/google-chrome/NativeMessagingHosts" ;;
      chromium) echo "$HOME/.config/chromium/NativeMessagingHosts" ;;
      brave)    echo "$HOME/.config/BraveSoftware/Brave-Browser/NativeMessagingHosts" ;;
      edge)     echo "$HOME/.config/microsoft-edge/NativeMessagingHosts" ;;
    esac
  fi
}

for b in "${BROWSERS[@]}"; do
  dir="$(host_dir_for "$b")"
  [[ -z "$dir" ]] && { echo "skip: unknown browser $b"; continue; }
  mkdir -p "$dir"
  out="$dir/$HOST_NAME.json"
  sed -e "s|__HELPER_PATH__|$WRAPPER|" -e "s|__EXTENSION_ID__|$EXT_ID|" "$TEMPLATE" > "$out"
  echo "installed host manifest: $out"
done

echo
echo "Done. Fully quit and reopen the browser, then click the DLoader icon —"
echo "the header pill should read \"helper ready\"."
