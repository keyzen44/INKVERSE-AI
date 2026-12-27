#!/usr/bin/env sh
# Restore a verified backup into the production stack.
#
#   ./deploy/restore.sh deploy/backups/inkverse-YYYYMMDDTHHMMSSZ.json --yes
#
# The script verifies the checksum, stops Caddy and the app so no request or
# in-memory save can race the restore, restores in the one-off tools container,
# then restarts the app and edge.
# It never deletes the backup file. Take a fresh backup first.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
COMPOSE_FILE="$ROOT/deploy/compose.production.yaml"
ENV_FILE="$ROOT/deploy/.env.production"
SOURCE=${1:-}
CONFIRM=${2:-}

if [ -z "$SOURCE" ] || [ "$CONFIRM" != "--yes" ]; then
  echo "usage: $0 <backup.json> --yes" >&2
  exit 1
fi
if [ ! -f "$SOURCE" ]; then
  echo "backup not found: $SOURCE" >&2
  exit 1
fi
if [ ! -f "$SOURCE.sha256" ]; then
  echo "checksum file not found: $SOURCE.sha256" >&2
  exit 1
fi
( cd "$(dirname "$SOURCE")" && sha256sum -c "$(basename "$SOURCE").sha256" )

NAME=$(basename "$SOURCE")
compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

# Stop the writers, not just the edge: a running app would otherwise save its
# in-memory document over the restored state.
compose stop caddy app
compose cp "$SOURCE" "app:/app/data/restore-$NAME"
compose run --rm -T tools restore "/app/data/restore-$NAME"
compose run --rm -T --entrypoint sh tools -c "rm -f /app/data/restore-$NAME"
compose up -d app caddy
echo "restore complete; verify /api/health/ready and a known story before announcing service."
