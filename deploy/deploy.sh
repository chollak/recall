#!/usr/bin/env bash
# Runs on the VPS (over Tailscale SSH from the deploy workflow) in ~/recall/deploy:
#   deploy.sh <image>   pull, migrate, restart, wait for /api/health; on failure go back to the last good image
#
# Prints statuses only: the Actions log must never show a value from .env.production.
# Exit codes: 0 deployed and healthy; 2 failed and rolled back; 3 failed and the rollback failed too.
set -euo pipefail
cd "$(dirname "$0")"

IMAGE="${1:?usage: deploy.sh <image>}"
GOOD_FILE=.last-good-image
# The compose file that ran the last good image: a rollback needs its commands, not the new ones.
GOOD_COMPOSE=.last-good-compose.yml
COMPOSE_FILE=docker-compose.prod.yml
HEALTH_URL="http://127.0.0.1:${WEB_HOST_PORT:-3100}/api/health"

say() { printf 'recall-deploy: %s\n' "$*"; }
# The Go image is built from the same commit: ghcr.io/x/recall:<sha> -> ghcr.io/x/recall-go:<sha>.
go_image() { printf '%s-go:%s' "${1%:*}" "${1##*:}"; }
compose() { RECALL_IMAGE="$1" RECALL_GO_IMAGE="$(go_image "$1")" docker compose -f "$COMPOSE_FILE" --env-file .env.production "${@:2}"; }

[ -f .env.production ] || { say ".env.production is missing; see deploy/README.md"; exit 1; }

healthy() {
  for attempt in $(seq 1 45); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$HEALTH_URL" || true)" = "200" ]; then
      say "healthy after $attempt attempt(s)"
      return 0
    fi
    sleep 2
  done
  return 1
}

# The web answers /api/health; the other services have no probe, so check they stay up a while.
services_stay_up() {
  sleep 20
  local svc id state
  for svc in $(compose "$1" config --services); do
    [ "$svc" = migrate ] && continue
    id="$(compose "$1" ps -q "$svc")"
    state="$(docker inspect -f '{{.State.Running}} {{.RestartCount}}' "$id" 2>/dev/null || true)"
    [ "$state" = "true 0" ] || { say "$svc did not stay up ($state)"; return 1; }
  done
}

# A host port can move between services (3101: Node bot -> recall-go, and back on a rollback).
# If compose starts the new owner before the old one lets go, the bind fails. Then stop every
# app container (Postgres keeps running) and start again, which frees the port first.
start_stack() {
  compose "$1" up -d --remove-orphans >/dev/null 2>&1 && return 0
  say "up failed; stopping the app containers and starting again"
  local id
  for id in $(docker ps -q --filter label=com.docker.compose.project=recall); do
    [ "$(docker inspect -f '{{index .Config.Labels "com.docker.compose.service"}}' "$id")" = postgres ] ||
      docker stop "$id" >/dev/null
  done
  compose "$1" up -d --remove-orphans >/dev/null 2>&1
}

up() {
  compose "$1" pull --quiet &&
    start_stack "$1" &&
    healthy && services_stay_up "$1"
}

# Each image is ~2 GB on a small disk. Keep the newest KEEP_IMAGES of this repository plus the
# current and last good ones; every image also stays in the registry, so a rollback can pull it again.
prune_old_images() {
  prune_repo "${IMAGE%:*}" "$1" "$2"
  prune_repo "${IMAGE%:*}-go" "$(go_image "$1")" "$([ -n "$2" ] && go_image "$2")"
}

prune_repo() {
  local repo="$1" keep="${KEEP_IMAGES:-3}" removed=0 n=0 ref
  while read -r ref; do
    n=$((n + 1))
    [ "$n" -le "$keep" ] && continue
    [ "$ref" = "$2" ] || [ "$ref" = "$3" ] && continue
    docker image rm "$ref" >/dev/null 2>&1 && removed=$((removed + 1))
  done < <(docker image ls "$repo" --format '{{.CreatedAt}}\t{{.Repository}}:{{.Tag}}' | sort -r | cut -f2)
  say "removed $removed old ${repo##*/} image(s), kept $keep newest"
}

good="$(cat "$GOOD_FILE" 2>/dev/null || true)"
say "deploying ${IMAGE##*:} (last good ${good##*:})"
if up "$IMAGE"; then
  printf '%s\n' "$IMAGE" >"$GOOD_FILE"
  cp "$COMPOSE_FILE" "$GOOD_COMPOSE"
  # Untagged leftovers of Recall images only: other projects on this server keep theirs.
  docker image prune -f --filter "label=org.opencontainers.image.source=https://github.com/chollak/recall" >/dev/null
  prune_old_images "$IMAGE" "$good"
  say "deployed"
  exit 0
fi
compose "$IMAGE" ps --format '{{.Service}} {{.State}} {{.Status}}' | sed 's/^/  | /'
[ -n "$good" ] || { say "failed and there is no good image to roll back to"; exit 3; }
say "failed; rolling back to ${good##*:}"
# Migrations only add; the previous code runs on the newer schema.
[ -f "$GOOD_COMPOSE" ] && COMPOSE_FILE="$GOOD_COMPOSE"
if up "$good"; then say "rolled back, healthy"; exit 2; fi
say "the rollback failed too"
exit 3
