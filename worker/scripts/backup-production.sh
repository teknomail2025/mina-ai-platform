#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

required=(CLOUDFLARE_API_TOKEN CLOUDFLARE_ACCOUNT_ID CLOUDFLARE_R2_ACCESS_KEY_ID CLOUDFLARE_R2_SECRET_ACCESS_KEY BACKUP_S3_ENDPOINT BACKUP_S3_REGION BACKUP_S3_ACCESS_KEY_ID BACKUP_S3_SECRET_ACCESS_KEY BACKUP_S3_BUCKET AGE_RECIPIENT)
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then
    echo "::error::Required backup secret/environment variable is missing: ${name}"
    exit 1
  fi
done

command -v npx >/dev/null
command -v rclone >/dev/null
command -v age >/dev/null
command -v sha256sum >/dev/null

work_dir="$(mktemp -d)"
trap 'rm -rf "$work_dir"' EXIT
snapshot_date="$(date -u +%Y/%m/%d)"
snapshot_name="mina-production-${snapshot_date//\//-}.tar.gz.age"
mkdir -p "$work_dir/snapshot/r2"

# Export the production D1 database, including durable Mina memory and admin data.
npx --yes wrangler@4.175.0 d1 export mina-ai-db \
  --remote \
  --config worker/wrangler.production.toml \
  --output "$work_dir/snapshot/production-d1.sql"

# Copy the complete production R2 bucket into the temporary snapshot directory.
rclone config create mina-source s3 \
  provider Cloudflare \
  env_auth false \
  access_key_id "$CLOUDFLARE_R2_ACCESS_KEY_ID" \
  secret_access_key "$CLOUDFLARE_R2_SECRET_ACCESS_KEY" \
  endpoint "https://${CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com" \
  region auto \
  no_check_bucket true
rclone copy "mina-source:mina-temporary-files" "$work_dir/snapshot/r2" --checksum --transfers 4 --checkers 8

# Record file-level checksums inside the encrypted archive.
(
  cd "$work_dir/snapshot"
  find . -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
)

tar -C "$work_dir" -czf - snapshot | age -r "$AGE_RECIPIENT" -o "$work_dir/$snapshot_name"

# Upload only the client-side encrypted archive to the separately configured S3 backup destination.
rclone config create mina-backup s3 \
  provider Other \
  env_auth false \
  access_key_id "$BACKUP_S3_ACCESS_KEY_ID" \
  secret_access_key "$BACKUP_S3_SECRET_ACCESS_KEY" \
  endpoint "$BACKUP_S3_ENDPOINT" \
  region "$BACKUP_S3_REGION" \
  no_check_bucket true
rclone mkdir "mina-backup:$BACKUP_S3_BUCKET/mina-ai"
rclone copyto "$work_dir/$snapshot_name" "mina-backup:$BACKUP_S3_BUCKET/mina-ai/$snapshot_name" --checksum

echo "Encrypted backup uploaded: $BACKUP_S3_BUCKET/mina-ai/$snapshot_name"
