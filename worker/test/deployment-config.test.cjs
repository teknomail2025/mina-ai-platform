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
  assert.match(productionPreviewVars, /^ALLOWED_ORIGINS = "https:\/\/teknomail2025\.github\.io"$/m);
  assert.doesNotMatch(productionPreviewVars, /localhost|127[.]0[.]0[.]1|ALLOW_LOCAL_ORIGINS/);
  assert.doesNotMatch(previewConfig, /localhost|127[.]0[.]0[.]1|ALLOW_LOCAL_ORIGINS/);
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

test("GitHub Pages production deployment is manual-only", () => {
  const trigger = pagesWorkflow.split("\n\npermissions:")[0].split("on:\n")[1] || "";
  assert.match(trigger, /^\s+workflow_dispatch:\s*$/m);
  assert.doesNotMatch(trigger, /^\s+push:/m);
});

test("GitHub Actions use immutable action SHAs and secret-bearing Preview runs only from trusted main", () => {
  const workflowDir = path.join(root, ".github/workflows");
  const pinnedFiles = [
    "mina-worker-tests.yml",
    "mina-self-healing-runner.yml",
    "test-pr.yml",
    "pages.yml",
    "preview-smoke.yml",
    "validate-pr.yml",
    "validate-worker-pr.yml"
  ];
  for (const file of pinnedFiles) {
    const workflow = fs.readFileSync(path.join(workflowDir, file), "utf8");
    for (const [, actionRef] of workflow.matchAll(/^\s*uses:\s*([^\s#]+)/gm)) {
      assert.match(actionRef, /@[0-9a-f]{40}$/, file + " must pin " + actionRef + " to an immutable commit SHA");
    }
  }
  const preview = fs.readFileSync(path.join(workflowDir, "preview-smoke.yml"), "utf8");
  assert.match(preview, /^on:\s*\n\s+workflow_dispatch:/m);
  assert.doesNotMatch(preview, /^\s+pull_request:/m);
  assert.match(preview, /if: github.ref == 'refs\/heads\/main'/);
  assert.match(preview, /head.repo.full_name == \$repo/);
  assert.match(preview, /persist-credentials: false/);
  assert.match(preview, /wrangler@4\.167\.0/);
  assert.match(preview, /pull-requests: read/);
  assert.match(preview, /deployments: write/);
  const pages = fs.readFileSync(path.join(workflowDir, "pages.yml"), "utf8");
  assert.match(pages, /cancel-in-progress: false/);
  const workerTests = fs.readFileSync(path.join(workflowDir, "mina-worker-tests.yml"), "utf8");
  assert.match(workerTests, /permissions:\n  contents: read/);
});
