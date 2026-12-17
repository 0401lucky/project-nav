#!/usr/bin/env bash
set -euo pipefail
umask 077

state=${STATE_DIRECTORY:?run via project-nav.service}
remote=ghcr.io/0401lucky/project-nav:latest
local_image=personal-bookmark-nav:latest
compose=(docker compose -f compose.server.yml)
exec 9>"$state/lock"
flock -n 9 || exit 0

# This updater only operates on the existing, data-backed Compose installation.
test -s data/nav.sqlite
test -s .env
test "$("${compose[@]}" config --images nav)" = "$local_image"
container=$("${compose[@]}" ps -q nav)
previous=$(docker inspect -f '{{.Image}}' "$container")
docker pull --quiet "$remote" >/dev/null
candidate=$(docker image inspect -f '{{.Id}}' "$remote")
if [[ "$candidate" == "$previous" ]]; then exit 0; fi
if [[ -f "$state/failed" && $(cat "$state/failed") == "$candidate" ]]; then
  echo "Skipping previously failed image $candidate" >&2
  exit 1
fi
revision=$(docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$candidate")
[[ "$revision" =~ ^[0-9a-f]{40}$ ]]

activate() {
  docker tag "$1" "$local_image" || return 1
  "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 90 nav || return 1
  local id
  id=$("${compose[@]}" ps -q nav) || return 1
  [[ $(docker inspect -f '{{.Image}}' "$id") == "$1" ]] || return 1
  curl -fsS --max-time 5 http://127.0.0.1:8096/ >/dev/null || return 1
  [[ $(curl -sS --max-time 5 -o /dev/null -w '%{http_code}' http://127.0.0.1:8096/api/bootstrap) == 401 ]]
}

rollback() {
  trap - EXIT
  echo "Deployment failed, restoring $previous" >&2
  if ! activate "$previous"; then
    echo "Rollback failed, manual intervention required" >&2
  fi
  exit 1
}

echo "Deploying $revision"
docker tag "$previous" personal-bookmark-nav:previous
# Quarantine before cutover so a failed release cannot cause repeated restarts.
printf '%s\n' "$candidate" > "$state/failed"
trap rollback EXIT
"${compose[@]}" stop nav
tar -czf "$state/backup.tmp" data
mv "$state/backup.tmp" "$state/previous.tar.gz"
activate "$candidate" || exit 1
trap - EXIT
printf '%s\n' "$revision" > .deployed-revision
rm -f "$state/failed"
echo "Running $revision"
