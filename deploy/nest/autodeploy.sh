#!/usr/bin/env bash
# Pull-based deploy for a single HackTrail server (written for Hack Club Nest).
# A systemd timer runs this every few minutes. It deploys origin/main only after every
# GitHub check on that commit has passed, and rolls back if the new build fails or the
# restarted service does not report healthy. No credentials leave the server.
set -euo pipefail

# Wrapping everything in a function makes bash read the whole script before running it,
# so a `git pull` that changes this file cannot corrupt the run in progress.
main() {
  local repo="${HACKTRAIL_REPO:-Swamstick911/HackTrail}"
  local branch="${HACKTRAIL_BRANCH:-main}"
  local service="${HACKTRAIL_SERVICE:-hacktrail}"
  local state="${HACKTRAIL_DEPLOY_STATE:-$HOME/.hacktrail-deploy-skip}"

  # systemd already avoids overlapping runs of a oneshot unit; the lock also guards manual runs.
  if command -v flock >/dev/null; then
    exec 9>"${TMPDIR:-/tmp}/hacktrail-deploy.lock"
    flock -n 9 || { echo "Another deploy is running."; return 0; }
  fi

  # nvm is not written for strict mode (unset variables, non-zero returns), so load it without.
  set +eu
  # shellcheck disable=SC1091
  source "$HOME/.nvm/nvm.sh"
  set -eu
  command -v node >/dev/null || { echo "Node.js was not found after loading nvm."; return 1; }
  git fetch --quiet origin "$branch"
  local current target
  current=$(git rev-parse HEAD)
  target=$(git rev-parse "origin/$branch")
  [ "$current" = "$target" ] && return 0
  if [ -f "$state" ] && grep -qx "$target" "$state"; then return 0; fi

  local checks
  if ! checks=$(curl -fsS --max-time 20 -H 'Accept: application/vnd.github+json' \
    "https://api.github.com/repos/$repo/commits/$target/check-runs?per_page=100"); then
    echo "Could not read GitHub checks for ${target:0:7}; will retry."
    return 0
  fi
  local verdict
  verdict=$(node -e '
    const runs = JSON.parse(require("fs").readFileSync(0, "utf8")).check_runs ?? [];
    if (!runs.length) console.log("pending");
    else if (runs.some((r) => r.status === "completed" && r.conclusion !== "success" && r.conclusion !== "skipped")) console.log("failed");
    else if (runs.every((r) => r.status === "completed")) console.log("passed");
    else console.log("pending");
  ' <<<"$checks")
  case "$verdict" in
    pending) echo "Checks still running for ${target:0:7}."; return 0 ;;
    failed)
      echo "Checks failed for ${target:0:7}; not deploying it."
      echo "$target" >>"$state"
      return 0
      ;;
  esac

  echo "Deploying ${current:0:7} -> ${target:0:7}"
  if git merge --ff-only --quiet "origin/$branch" && build && restart_and_check "$service"; then
    echo "Deployed ${target:0:7}."
    return 0
  fi
  echo "Deploy of ${target:0:7} failed; rolling back to ${current:0:7}."
  echo "$target" >>"$state"
  git reset --hard --quiet "$current"
  build && restart_and_check "$service" && echo "Rolled back to ${current:0:7}."
}

build() {
  npm ci --no-audit --no-fund --loglevel=error && npm run build --silent >/dev/null
}

restart_and_check() {
  systemctl restart "$1"
  local origin host port
  origin=$(grep -E '^HACKTRAIL_ORIGIN=' .env | cut -d= -f2-)
  host=${origin#*://}
  port=$(grep -E '^HACKTRAIL_PLATFORM_PORT=' .env | cut -d= -f2- || true)
  for _ in $(seq 1 20); do
    sleep 2
    if curl -fs --max-time 5 -H "Host: $host" "http://127.0.0.1:${port:-47657}/api/health" >/dev/null; then
      return 0
    fi
  done
  echo "Service did not become healthy."
  return 1
}

main "$@"
