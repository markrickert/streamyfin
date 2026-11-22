#!/usr/bin/env bash
# Runs one screenshot flow with the instance settings from the environment.
#
#   e2e/suites/screenshots/run.sh <flow name> <out dir> [device]
#
# Settings come from the shell, or from e2e/suites/screenshots/.env.local (gitignored; copy
# .env.example). A value already in the shell wins over the file. Nothing instance-specific
# is committed, and none of it is echoed: Maestro receives it as MAESTRO_* variables.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo="$(cd "$here/../../.." && pwd)"

flow="${1:?usage: run.sh <flow name> <out dir> [device]}"
out="${2:?usage: run.sh <flow name> <out dir> [device]}"
device="${3:-}"

env_file="$here/.env.local"
if [ -f "$env_file" ]; then
  while IFS='=' read -r key value; do
    case "$key" in ''|'#'*) continue ;; esac
    # a variable already set in the shell wins
    [ -z "${!key:-}" ] && export "$key=$value"
  done < "$env_file"
fi

case "$flow" in
  bootstrap-login-*|ensure-login-*) required=(MAESTRO_JELLYFIN_URL MAESTRO_JELLYFIN_USER MAESTRO_JELLYFIN_PASS) ;;
  bootstrap-seerr-*|ensure-seerr-*|seerr-*) required=(MAESTRO_SEERR_URL MAESTRO_SEERR_PASS) ;;
  *) required=() ;;
esac
for name in ${required[@]+"${required[@]}"}; do
  if [ -z "${!name:-}" ]; then
    echo "run.sh: $name is not set: export it or add it to $env_file (see .env.example)" >&2
    exit 2
  fi
done

args=(--flow "$here/flows/$flow.yml" --out "$out")
[ -n "$device" ] && args+=(--device "$device")
exec python3 "$repo/e2e/bench/maestro.py" "${args[@]}"
