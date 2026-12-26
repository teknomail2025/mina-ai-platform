#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(BACKUP_S3_ENDPOINT BACKUP_S3_REGION BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY BACKUP_S3_BUCKET AGE_IDENTITY)
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::Required restore-drill secret/environment variable is missing: ${name}"
    exit 1
  fi
done

archive_name="${1:-}"
if [[ -z "$archive_name" || "$archive_name" != mina-production-*.tar.gz.age || "$archive_name" == *"/"* || "$archive_name" == *".."* ]]; then
  echo "::error::Pass the exact backup filename (mina-production-YYYY-MM-DD.tar.gz.age); paths are not accepted."
  exit 2
fi

for command_name in rclone age tar sha256sum sqlite3 python3; do
  command -v "$command_name" >/dev/null
done

work_dir="$(mktemp -d)"
identity_file="$work_dir/age-identity.txt"
trap 'rm -rf "$work_dir"' EXIT
printf '%s\n' "$AGE_IDENTITY" > "$identity_file"
chmod 600 "$identity_file"

rclone config create mina-backup s3 \
  provider Other \
  env_auth false \
  access_key_id "$BACKUP_S3_ACCESS_KEY_ID" \
  secret_access_key "$BACKUP_S3_SECRET_ACCESS_KEY" \
  endpoint "$BACKUP_S3_ENDPOINT" \
  region "$BACKUP_S3_REGION" \
  no_check_bucket true

encrypted_archive="$work_dir/$archive_name"
rclone copyto "mina-backup:$BACKUP_S3_BUCKET/mina-ai/$archive_name" "$encrypted_archive" --checksum
age --decrypt --identity "$identity_file" --output "$work_dir/backup.tar.gz" "$encrypted_archive"

# Validate every tar member before extraction; reject traversal and link/device entries.
mkdir "$work_dir/extracted"
python3 - "$work_dir/backup.tar.gz" "$work_dir/extracted" <<'PY'
import pathlib
import sys
import tarfile

archive_path, destination = sys.argv[1], pathlib.Path(sys.argv[2])
with tarfile.open(archive_path, "r:gz") as archive:
    members = archive.getmembers()
    if not members:
        raise SystemExit("Backup archive is empty.")
    for member in members:
        path = pathlib.PurePosixPath(member.name)
        if path.is_absolute() or ".." in path.parts or not path.parts or path.parts[0] != "snapshot":
            raise SystemExit(f"Unsafe archive path: {member.name}")
        if not (member.isdir() or member.isreg()):
            raise SystemExit(f"Unsupported archive entry type: {member.name}")
    archive.extractall(destination, members=members)
PY
snapshot_dir="$work_dir/extracted/snapshot"
[[ -s "$snapshot_dir/production-d1.sql" ]] || { echo "::error::D1 SQL export is missing or empty."; exit 1; }
[[ -f "$snapshot_dir/SHA256SUMS" ]] || { echo "::error::SHA256 manifest is missing."; exit 1; }
[[ -d "$snapshot_dir/r2" ]] || { echo "::error::R2 snapshot directory is missing."; exit 1; }

(
  cd "$snapshot_dir"
  sha256sum --check SHA256SUMS
)

# Restore the SQL dump into a disposable local SQLite database only.
sqlite3 "$work_dir/restore-check.sqlite" < "$snapshot_dir/production-d1.sql"
integrity="$(sqlite3 "$work_dir/restore-check.sqlite" 'PRAGMA integrity_check;')"
[[ "$integrity" == "ok" ]] || { echo "::error::SQLite integrity_check failed: $integrity"; exit 1; }

table_count="$(sqlite3 "$work_dir/restore-check.sqlite" "SELECT COUNT(*) FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%';")"
r2_file_count="$(find "$snapshot_dir/r2" -type f | wc -l | tr -d ' ')"
echo "Restore drill passed: archive decrypted, SHA-256 verified, D1 SQL imported locally, SQLite integrity=ok, tables=$table_count, R2 files=$r2_file_count."
echo "No Cloudflare D1 or R2 write/restore operation was performed."
