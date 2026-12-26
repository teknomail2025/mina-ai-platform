const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const rootPreview = fs.readFileSync(path.join(root, "wrangler.toml"), "utf8");
const rootPackage = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const previewConfig = fs.readFileSync(path.join(root, "worker/wrangler.toml"), "utf8");
const productionConfig = fs.readFileSync(path.join(root, "worker/wrangler.production.toml"), "utf8");
const previewMigrationConfig = fs.readFileSync(path.join(root, "worker/wrangler.preview-migrations.toml"), "utf8");
const deployWorkflow = fs.readFileSync(path.join(root, ".github/workflows/deploy-worker.yml"), "utf8");
const pagesWorkflow = fs.readFileSync(path.join(root, ".github/workflows/pages.yml"), "utf8");
const backupWorkflow = fs.readFileSync(path.join(root, ".github/workflows/backup-production.yml"), "utf8");
const restoreDrillWorkflow = fs.readFileSync(path.join(root, ".github/workflows/restore-backup-drill.yml"), "utf8");
const frontend = fs.readFileSync(path.join(root, "app.js"), "utf8");
const packageJson = JSON.parse(fs.readFileSync(path.join(root, "worker/package.json"), "utf8"));

test("repository-root Wrangler config is Preview-only and matches Cloudflare Build service", () => {
  assert.match(rootPreview, /^name = "mina-ai-platform"$/m);
  assert.ok(rootPreview.includes('main = "worker/src/index.js"'));
  assert.match(rootPreview, /^database_id = "a0c9df12-44bc-4e58-866c-25a3651edd66"$/m);
  assert.doesNotMatch(rootPreview, /bdf7737f-b4b2-4158-982b-b7c7483ca702/);
  assert.equal(rootPackage.devDependencies.wrangler, "4.167.0");
});

test("Cloudflare Worker Preview and migration configs use isolated D1/R2 resources", () => {
  assert.match(previewConfig, /^name = "mina-ai-platform"$/m);
  assert.match(previewConfig, /^\[previews\]$/m);
  assert.match(previewConfig, /^database_name = "mina-ai-db-preview"$/m);
  assert.match(previewConfig, /^database_id = "a0c9df12-44bc-4e58-866c-25a3651edd66"$/m);
  assert.match(previewConfig, /^bucket_name = "mina-temporary-files-preview"$/m);
  assert.doesNotMatch(previewConfig, /bdf7737f-b4b2-4158-982b-b7c7483ca702/);
  assert.match(previewMigrationConfig, /^name = "mina-ai-platform"$/m);
  assert.match(previewMigrationConfig, /^database_id = "a0c9df12-44bc-4e58-866c-25a3651edd66"$/m);
  assert.doesNotMatch(previewMigrationConfig, /bdf7737f-b4b2-4158-982b-b7c7483ca702/);
});

test("production deployment and frontend target mina-ai-api with production storage", () => {
  assert.match(productionConfig, /^name = "mina-ai-api"$/m);
  assert.match(productionConfig, /^ALLOWED_ORIGINS = "https:\/\/teknomail2025\.github\.io"$/m);
  assert.match(productionConfig, /^ALLOW_LOCAL_ORIGINS = "false"$/m);
  const productionPreviewVars = productionConfig.split("[previews.vars]")[1]?.split("[[previews.")[0] || "";
  assert.match(productionPreviewVars, /^ALLOW_LOCAL_ORIGINS = "true"$/m);
  assert.match(productionConfig, /^database_name = "mina-ai-db"$/m);
  assert.match(productionConfig, /^database_id = "bdf7737f-b4b2-4158-982b-b7c7483ca702"$/m);
  assert.match(productionConfig, /^bucket_name = "mina-temporary-files"$/m);
  assert.match(productionConfig, /^crons = \["\* \* \* \* \*"\]$/m);
  assert.match(productionConfig, /^database_name = "mina-ai-db-preview"$/m);
  assert.match(productionConfig, /^database_id = "a0c9df12-44bc-4e58-866c-25a3651edd66"$/m);
  assert.match(productionConfig, /^bucket_name = "mina-temporary-files-preview"$/m);
  assert.match(frontend, /https:\/\/mina-ai-api\.teknomail2025\.workers\.dev/);
  assert.match(deployWorkflow, /workingDirectory: worker/);
  assert.match(deployWorkflow, /command: deploy --config wrangler\.production\.toml/);
  assert.ok(deployWorkflow.includes("npx --yes wrangler@4 deploy --dry-run --config worker/wrangler.toml"));
  assert.ok(deployWorkflow.includes("npx --yes wrangler@4 deploy --dry-run --config wrangler.toml"));
  assert.ok(deployWorkflow.includes("workflow_dispatch:"));
  assert.doesNotMatch(deployWorkflow, /branches: \[main\]/);
  assert.match(packageJson.scripts.deploy, /wrangler\.production\.toml/);
  assert.match(packageJson.scripts.test, /^node scripts\/run-tests\.mjs$/);
});

test("README security documentation matches implemented login and revocable session controls", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(readme, /15 dakikalık pencerede/);
  assert.match(readme, /beş başarısız denemeden/);
  assert.match(readme, /D1 oturum kaydıyla doğrulanır/);
  assert.match(readme, /ilgili oturum kaydını silerek tokenı hemen geçersiz kılar/);
  assert.ok(readme.includes("`GET /api/auth/sessions`"));
  assert.ok(readme.includes("`DELETE /api/auth/sessions/{sessionId}`"));
  assert.doesNotMatch(readme, /Sunucu tarafında token iptal listesi yoktur/);
  assert.doesNotMatch(readme, /şu an belirlenen değer: `Argion`/);
});

test("README documents manual-only deployment and opt-in background task safety", () => {
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");
  assert.match(readme, /Yalnızca açıkça `background` olarak işaretlenen görevler dakikalık zamanlayıcıyla çalışır/);
  assert.match(readme, /Üretim dağıtımı yalnızca/);
  assert.match(deployWorkflow, /workflow_dispatch:/);
});

test("GitHub Pages deployment actions are pinned to immutable commit SHAs", () => {
  const actionRefs = [...pagesWorkflow.matchAll(/^\s+uses:\s+([^\s#]+)(?:\s+#.*)?$/gm)].map(match => match[1]);
  assert.equal(actionRefs.length, 5);
  for (const ref of actionRefs) assert.match(ref, /^[^@]+@[0-9a-f]{40}$/, "Pages deployment action must be SHA-pinned: " + ref);
});

test("GitHub Pages memory smoke test uses the required compare-and-swap version", () => {
  assert.match(pagesWorkflow, /expectedUpdatedAt:\s*null/);
});

test("Pages browser smoke test allows localhost only in its local development Worker", () => {
  const browserTest = pagesWorkflow.split("      - name: Browser UI language runtime test")[1]?.split("      - name: Verify required frontend files")[0] || "";
  assert.match(browserTest, /--var DEPLOYMENT_ENV:development/);
  assert.match(browserTest, /--var ALLOW_LOCAL_ORIGINS:true/);
  assert.match(browserTest, /--var ALLOWED_ORIGINS:[^\n]*127\.0\.0\.1:8000/);
  assert.match(productionConfig, /^ALLOW_LOCAL_ORIGINS = "false"$/m);
});

test("GitHub Pages production deployment is manual-only", () => {
  const trigger = pagesWorkflow.split(/\r?\n\r?\npermissions:/)[0].split(/on:\r?\n/)[1] || "";
  assert.match(trigger, /^\s+workflow_dispatch:\s*$/m);
  assert.doesNotMatch(trigger, /^\s+push:/m);
});

test("production backup and restore workflows run only from trusted main", () => {
  for (const workflow of [backupWorkflow, restoreDrillWorkflow]) {
    assert.match(workflow, /if: github\.repository == 'teknomail2025\/mina-ai-platform' && github\.ref == 'refs\/heads\/main'/);
    assert.match(workflow, /ref: main/);
    assert.match(workflow, /persist-credentials: false/);
  }
});
