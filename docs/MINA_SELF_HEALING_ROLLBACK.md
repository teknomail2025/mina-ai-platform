# Mina self-healing rollback procedure

## Purpose

A failed or harmful Mina self-healing repair must never be silently overwritten or automatically deployed. The rollback workflow creates a **review-only revert pull request** for one exact, already-merged Mina repair commit.

## Preconditions

- The target commit must be on the current `main` history.
- It must be a single-parent commit authored by `mina-self-healing[bot]`.
- Its subject must begin with `Mina self-healing: validated repair`.
- Every changed path must be in the existing self-healing allowlist: `worker/src/index.js`, `app.js`, `auth.js`, `voice.js`, or `i18n.js`.
- A rollback branch for the same target must not already exist.

## Operator procedure

1. Identify the exact merged repair commit SHA from its GitHub pull request.
2. Confirm the incident and decide that reverting that exact commit is appropriate.
3. In GitHub Actions, manually run **Mina self-healing approved rollback**.
4. Supply the full 40-character commit SHA and a concise reason.
5. Inspect the generated rollback pull request and its complete diff.
6. Run the normal regression, self-healing, syntax, and Worker dry-run checks.
7. A repository maintainer must independently review and explicitly merge the rollback PR. Production deployment remains a separate action.

## Safety properties

- The validation job has read-only repository permissions.
- The write-enabled job runs only after target validation succeeds.
- It rejects non-bot commits, merge commits, commits outside current main history, out-of-allowlist paths, and duplicate rollback attempts already recorded on main.
- It uses `git revert`; it does not force-push or rewrite history.
- It creates a PR only. It never merges, deploys, rewrites D1, or deletes R2 objects.
- If later commits conflict with the revert, the workflow fails rather than resolving conflicts automatically.

## Important limitation

This is an application-code rollback path, not a complete infrastructure/data rollback. Database migrations, D1/PostgreSQL state, R2/S3 objects, secrets, external side effects, and user-generated data need separate, explicitly tested recovery procedures. A rollback PR can itself fail tests and must not be merged until reviewed.

## Acceptance checklist

- [ ] Workflow YAML passes repository workflow validation.
- [ ] Invalid SHA and non-main target are rejected.
- [ ] Non-bot, merge, and out-of-allowlist commits are rejected.
- [ ] A valid bot repair produces a revert PR without merging it.
- [ ] Duplicate rollback branch/attempt is rejected safely.
- [ ] Conflicting revert exits without force-push or deployment.
- [ ] Regression suite and Worker dry-run pass on the rollback PR.
