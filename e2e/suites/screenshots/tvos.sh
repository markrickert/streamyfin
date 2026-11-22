#!/usr/bin/env bash
# Apple TV screenshot pass. Maestro cannot drive tvOS (see the learned fact
# maestro-cannot-drive-tvos), and Xcode 27 has no Simulator.app, so this presses the Siri Remote
# keys by sending keystrokes to DeviceHub with AppleScript and captures with `simctl io`.
#
#   tvos.sh install <Streamyfin.app>              install over the current build, keeping its data
#   tvos.sh screens <out dir>                     the screens, shots 01 to 07; signs in first
#                                                 only when the app is signed out
#
# Needs: the Apple TV booted and selected in DeviceHub (click it in the sidebar once), and
# Accessibility access for the terminal running this. Screenshots go to
# <out dir>/tvos/takeScreenshot/<name>.png, the layout compare.ts reads.
# Reads MAESTRO_JELLYFIN_URL, MAESTRO_JELLYFIN_USER, MAESTRO_JELLYFIN_PASS (see .env.example).
#
# Key mapping in DeviceHub: arrows move the focus, Return is Select, Escape is Menu. The
# on-screen keyboard takes typed text, and the keypad Enter key commits it. Never press Select on
# a Home card (it starts playback) or on a toggle (it changes a setting): the flow only selects
# the server forms, the keyboard commit, one Library row and the Inactivity timeout row.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
bundle_id=com.fredrikburmester.streamyfin
mode="${1:?usage: tvos.sh install <app> | tvos.sh screens <out dir>}"

env_file="$here/.env.local"
if [ -f "$env_file" ]; then
  while IFS='=' read -r key value; do
    case "$key" in ''|'#'*) continue ;; esac
    [ -z "${!key:-}" ] && export "$key=$value"
  done < "$env_file"
fi

udid="${TVOS_UDID:-$(xcrun simctl list devices booted | grep 'Apple TV' | head -1 | sed -E 's/.*\(([0-9A-F-]{36})\).*/\1/')}"
[ -n "$udid" ] || { echo "tvos.sh: no booted Apple TV simulator" >&2; exit 2; }

case "$mode" in
  install)
    # simctl install keeps the app's data, so the session survives a swap of builds: both builds
    # share one app id.
    xcrun simctl install "$udid" "${2:?missing app path}"
    exit 0 ;;
  screens) out="${2:?missing out dir}" ;;
  *) echo "tvos.sh: unknown mode $mode" >&2; exit 2 ;;
esac
shots="$out/tvos/takeScreenshot"
mkdir -p "$shots"

shot() { xcrun simctl io "$udid" screenshot "$shots/$1.png" >/dev/null 2>&1; }

# DeviceHub only forwards keys once its display has been clicked. The click is harmless: it is
# not a Select.
focus() {
  osascript >/dev/null <<'AS'
tell application "System Events" to tell process "DeviceHub"
  set frontmost to true
  delay 0.4
  set p to position of window 1
  set s to size of window 1
  click at {(item 1 of p) + (item 1 of s) * 0.7, (item 2 of p) + 90}
end tell
AS
}

# press <up|down|left|right|select|menu> [seconds to wait after]
press() {
  local code
  case "$1" in up) code=126;; down) code=125;; left) code=123;; right) code=124;; select) code=36;; menu) code=53;; esac
  osascript -e "tell application \"System Events\" to key code $code"
  sleep "${2:-1.2}"
}

# type_text <env var name>: the value goes through the environment, so it never shows in `ps`.
type_text() {
  TVOS_TEXT="${!1}" osascript -e 'tell application "System Events" to keystroke (system attribute "TVOS_TEXT")'
  sleep 1
  osascript -e 'tell application "System Events" to key code 76'
  sleep 2.5
}

# Press the same key several times: a press that lands while the focus is still settling is lost,
# so a count that is too high is the safe way to reach an edge.
press_n() { local n="$1"; shift; for _ in $(seq "$n"); do press "$@" 0.6; done; sleep 0.8; }

launch() {
  xcrun simctl terminate "$udid" "$bundle_id" >/dev/null 2>&1 || true
  xcrun simctl launch "$udid" "$bundle_id" >/dev/null
}

# The signed-out screen is a logo and two lines of text on black, a signed-in one is mostly
# picture: under 5% of the pixels are lit.
signed_out() {
  local probe="$out/.probe.png"
  rm -f "$probe"
  xcrun simctl io "$udid" screenshot "$probe" >/dev/null 2>&1
  PROBE="$probe" bun -e '
    import fs from "node:fs";
    import { PNG } from "pngjs";
    const img = PNG.sync.read(fs.readFileSync(process.env.PROBE));
    let lit = 0;
    for (let i = 0; i < img.data.length; i += 4) if (img.data[i] + img.data[i + 1] + img.data[i + 2] > 60) lit++;
    process.exit(lit / (img.width * img.height) < 0.05 ? 0 : 1);
  '
}

sign_in() {
  for name in MAESTRO_JELLYFIN_URL MAESTRO_JELLYFIN_USER MAESTRO_JELLYFIN_PASS; do
    [ -n "${!name:-}" ] || { echo "tvos.sh: $name is not set (see .env.example)" >&2; exit 2; }
  done
  shot 00-login

  # Left is a wake key: the first press after a click does not always register. Then Select opens
  # the URL form and Select again opens the keyboard for its field.
  press left 1
  press select 3
  press select 3
  type_text MAESTRO_JELLYFIN_URL
  press down 1.2
  press select 6

  press_n 4 up
  press select 2.5
  type_text MAESTRO_JELLYFIN_USER
  press down 1.2
  press select 2.5
  type_text MAESTRO_JELLYFIN_PASS
  # Up to the first field, then Username, Password, Save this account, Log in.
  press_n 5 up
  press_n 3 down
  press select 20
}

launch
sleep 25
focus
if signed_out; then
  sign_in
  launch
  sleep 25
  focus
fi
rm -f "$out/.probe.png"
shot 01-home

# The tab bar selects a tab as it takes the focus: no Select needed.
press_n 2 up
press right 4
shot 02-search
press right 4
shot 03-favorites
press right 4
shot 04-library

# Library rows: Collections, Movies, Shows. Select only opens the Movies grid.
press down 1.5
press down 1.5
press select 8
shot 06-library-movies
press menu 3

press_n 2 up
press right 4
shot 05-settings

# Two Downs from the tab bar land on Inactivity timeout, which opens a modal of choices. No
# choice is selected, so no setting changes. The first Down reaches a toggle: never Select there.
press down 1.5
press down 1.5
press select 4
shot 07-settings-modal
press menu 3
