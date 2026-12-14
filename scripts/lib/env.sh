# shellcheck shell=bash
# Sourced by the Preprod scripts: loads the deployment's settings and secrets from one file outside
# the repository, ~/.telesphoros/preprod.env by default (TELESPHOROS_ENV names another). Copy
# scripts/preprod.env.example there and fill it in. A variable already set in the environment
# wins over the file. The file must be readable only by you, and outside the repository.

load_preprod_env() {
  local root="$1"
  local file="${TELESPHOROS_ENV:-$HOME/.telesphoros/preprod.env}"
  file="${file/#\~/$HOME}"
  if [ ! -e "$file" ]; then
    [ -n "${TELESPHOROS_ENV:-}" ] && { echo "TELESPHOROS_ENV: no file at $file" >&2; exit 1; }
    return 0
  fi
  case "$(cd "$(dirname "$file")" && pwd)/" in
    "$root"/*) echo "$file is inside the repository: move it out (it holds secrets)" >&2; exit 1 ;;
  esac
  local perms
  perms="$(stat -c '%a' "$file" 2>/dev/null || stat -f '%Lp' "$file")"
  if [ "${perms: -2}" != "00" ]; then
    echo "$file can be read by others (mode $perms): chmod 600 it" >&2
    exit 1
  fi
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%%$'\r'}"
    [[ "$line" =~ ^[[:space:]]*(#|$) ]] && continue
    [[ "$line" =~ ^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]] || {
      echo "$file: can't read the line \"${line%%=*}=…\"" >&2
      exit 1
    }
    key="${BASH_REMATCH[2]}"
    value="${BASH_REMATCH[3]}"
    # Drop a trailing comment after whitespace, then one pair of surrounding quotes.
    value="$(printf '%s' "$value" | sed -E 's/[[:space:]]+#.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')"
    if [[ "$value" =~ ^\"(.*)\"$ || "$value" =~ ^\'(.*)\'$ ]]; then value="${BASH_REMATCH[1]}"; fi
    value="${value/#\~/$HOME}"
    if [ -z "${!key:-}" ] && [ -n "$value" ]; then export "$key=$value"; fi
  done <"$file"
  echo "   settings from $file"
}
