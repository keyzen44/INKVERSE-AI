# Backup and recovery runbook

## What to back up

1. **PostgreSQL** (`inkverse-postgres` volume): the document row, accounts,
   sessions, journals, and relational mirror. Use `server/db/backup.js`, not a
   raw `pg_dump` alone, so the document and mirror are captured together.
2. **JSON mirror** (`inkverse-data` volume, `/app/data/store.json`): included in
   the app backup; useful for emergency inspection.
3. **Uploads** (`/app/data/uploads` or S3 bucket): file bytes are not in the
   database. Copy the volume/bucket.
4. **`INKVERSE_JOURNAL_KEY`**: without it, encrypted journal entries cannot be
   recovered. Store it separately from the data (for example, a password
   manager or secrets vault), not in the same backup archive.
5. **Configuration**: `deploy/.env.production` (encrypted) and any SMTP/provider
   credentials, also separately from the data.

## Scheduled backup

```bash
# cron: 02:15 UTC daily
15 2 * * * cd /opt/inkverse && ./deploy/backup.sh >> /var/log/inkverse-backup.log 2>&1
```

Then sync `deploy/backups/` to off-host encrypted storage and alert if the newest
file is older than 26 hours.

Check integrity:

```bash
cd deploy/backups
sha256sum -c inkverse-20261227T021500Z.json.sha256
head -c 400 inkverse-20261227T021500Z.json   # kind/data summary, no secrets printed
```

## Restore drill (staging)

1. Deploy the same release to staging with an isolated database.
2. Copy a production backup and its checksum.
3. Run `./deploy/restore.sh <backup> --yes`.
4. Verify `/api/health/ready`, log in, open a known story, open a journal entry,
   and download an attachment.
5. Record the restore duration and any missing key/volume.

A backup is not considered valid until a restore has been exercised. Do this at
least quarterly and after a schema migration.

## Emergency recovery without PostgreSQL

After a restore, the JSON mirror in `inkverse-data` may still be the
pre-restore copy until the app saves again; PostgreSQL is the source of truth
once `DATABASE_URL` is set. If the database is lost but `inkverse-data`
survives, `store.json` is the last written mirror. Start the app **without** `DATABASE_URL` (or point at a fresh
empty database), then use the JSON file. The app validates and normalizes the
document; do not hand-edit encrypted journal envelopes. Restore uploads from the
volume/S3 before announcing service.

If both are lost, restore the most recent off-host backup and accept the data
loss window. Never fabricate or seed placeholder records into production.

## Restore failure handling

- Checksum mismatch: stop. Do not restore. Retrieve another copy and investigate
  storage corruption.
- Migration error: keep the stack stopped, preserve logs, restore the
  pre-migration backup, and open an issue with the failing migration version.
- Journal decryption failures: verify the exact `INKVERSE_JOURNAL_KEY` belongs to
  the backup. Do not delete encrypted rows to "fix" the error.
- Partial uploads: the store may reference missing file ids. Restore uploads
  before allowing writes; report missing ids rather than inventing files.
