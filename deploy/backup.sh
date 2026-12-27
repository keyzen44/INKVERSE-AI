#!/usr/bin/env sh
# Back up the Inkverse document and relational mirror from the production stack.
#
#   ./deploy/backup.sh [output-directory]
#
# The app container performs a consistent read while online; PostgreSQL is
# available, so the backup contains the stored document plus the relational
# mirror. Copy the result off the host and keep the journal key separately.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
COMPOSE_FILE="$ROOT/deploy/compose.production.yaml"
ENV_FILE="$ROOT/deploy/.env.production"
OUT_DIR=${1:-"$ROOT/deploy/backups"}
STAMP=$(date -u +%Y%m%dT%H%M%SZ)
NAME="inkverse-$STAMP.json"
TARGET="$OUT_DIR/$NAME"
TEMP="/tmp/$NAME"

if [ ! -f "$ENV_FILE" ]; then
  echo "missing $ENV_FILE; copy deploy/.env.production.example and edit it" >&2
  exit 1
fi
mkdir -p "$OUT_DIR"

compose() {
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"
}

compose exec -T app node server/db/backup.js backup "$TEMP"
compose cp "app:$TEMP" "$TARGET"
compose exec -T app rm -f "$TEMP"
( cd "$OUT_DIR" && sha256sum "$NAME" > "$NAME.sha256" )
echo "backup written: $TARGET"
echo "checksum: $(cat "$TARGET.sha256")"
echo "Store $TARGET and deploy/.env.production's INKVERSE_JOURNAL_KEY separately."
