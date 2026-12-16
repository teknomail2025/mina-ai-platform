# Mina data integrity, privacy and recovery — roadmap 61–70

## 61. D1 consistency
The inspectD1Schema helper compares expected tables with SQLite's table catalog and runs PRAGMA foreign_key_check. Query failures and unavailable checks fail closed. It is diagnostic only; it does not repair data or prove semantic correctness of every row.

## 62. Schema rollback
validateSchemaRollbackPlan requires a complete reverse migration for every version being rolled back. It returns a plan marked backup-required and approval-required, never executes SQL. A down migration must be authored and reviewed alongside each future schema migration; destructive changes without a safe down path are marked irreversible.

## 63–64. R2 retention and deletion verification
planR2Retention classifies objects using explicit retention classes and configured lifetimes. Unknown classes and invalid timestamps are skipped rather than deleted. deleteExpiredR2Objects requires a verified, exact-key, time-limited approval plus an atomic, single-use approval-consumption adapter, deletes at most 100 objects per call, and checks bucket.head after each deletion. This module is not yet connected to a scheduled purge worker or a production R2 binding. Do not assign retention metadata to existing objects until the policy has been reviewed.

## 65. User data export
createUserDataExport creates a JSON export from explicitly supplied owner-scoped source snapshots and removes secret-like fields. It is not yet a complete product export endpoint. The current application does not yet have a general multi-user identity/ownership schema; therefore this helper must not be represented as exporting every user's account data. Browser-local chats, projects, timers and library content are outside the server-side D1/R2 backup unless separately exported by the client.

## 66. Secure deletion
createUserDataDeletionPlan requires exact confirmation, owner-matching resource IDs, and a verified, time-limited approval. executeVerifiedDeletion requires an atomic, single-use approval-consumption adapter plus deletion and post-delete verification adapters, and reports partial failures. No user data is deleted by this PR, and no public deletion endpoint is wired.

## 67–69. Backup, integrity and recovery tests
Existing PR #171 provides the encrypted daily/manual D1+R2 backup workflow, SHA-256 manifest, isolated local SQLite restore drill and R2 file-count validation. Its activation is blocked until secrets and an independent backup destination are configured; no production backup has been run. The new verifyBackupManifest helper adds regression coverage for missing, modified, unexpected and malformed manifest entries. A successful first backup and isolated restore remain required before declaring recovery readiness.

## 70. Privacy and data processing documentation
Data operations must be owner-scoped, least-privilege, auditable and explicitly approved for irreversible deletion. Export packages exclude credential-like fields. Retention must be documented by object class, and legal holds or active investigations must override expiry. Backup encryption keys must be kept separately from the backup destination. Do not log raw exported data, tokens, private keys or file contents.

## Release boundary
Migration 0016_data_lifecycle_audit.sql and pure helper functions are prepared but not applied to a live D1 database. The R2 deletion adapter is opt-in and not scheduled. Export/deletion APIs, UI, multi-user ownership, legal-hold integration and a real isolated Cloudflare staging restore remain follow-up integration work. No production data was read, exported, deleted or restored by this PR.
