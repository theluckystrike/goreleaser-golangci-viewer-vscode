'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  parseGoToolchainConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
} = require('../src/golintview');
const { GoToolchainViewModel } = require('../src/view');
const { editorHtml, csp } = require('../src/html');

const sampleReleaser = fs.readFileSync(path.join(__dirname, '..', 'samples', '.goreleaser.yaml'));
const sampleLint = fs.readFileSync(path.join(__dirname, '..', 'samples', '.golangci.yml'));

test('parses .goreleaser.yaml and flags CGO_ENABLED=1 and missing signs/sboms', () => {
  const parsed = parseGoToolchainConfig(sampleReleaser, '.goreleaser.yaml');
  assert.equal(parsed.meta.formatId, 'goreleaser');
  assert.ok(parsed.rows.length >= 6);
  const rules = parsed.findings.map((f) => f.rule);
  assert.ok(rules.includes('GORELEASER_CGO_ENABLED'));
  assert.ok(rules.includes('GORELEASER_NO_SIGN_SBOM'));
});

test('parses .golangci.yml cleanly and flags disabled core linter or enable-all', () => {
  const clean = parseGoToolchainConfig(sampleLint, '.golangci.yml');
  assert.equal(clean.meta.formatId, 'golangci');
  assert.equal(clean.findings.length, 0);

  const risky = parseGoToolchainConfig(Buffer.from('linters:\n  enable-all: true\n  disable:\n    - gosec\n'), '.golangci.yml');
  const rules = risky.findings.map((f) => f.rule);
  assert.ok(rules.includes('GOLANGCI_NO_TIMEOUT'));
  assert.ok(rules.includes('GOLANGCI_ENABLE_ALL'));
  assert.ok(rules.includes('GOLANGCI_CORE_DISABLED'));
});

test('parses go.work and flags old Go version and relative replace', () => {
  const gowork = `go 1.19\nuse (\n  ./api\n  ./worker\n)\nreplace example.com/shared => ../shared\n`;
  const parsed = parseGoToolchainConfig(Buffer.from(gowork), 'go.work');
  assert.equal(parsed.meta.formatId, 'gowork');
  const rules = parsed.findings.map((f) => f.rule);
  assert.ok(rules.includes('GOWORK_OLD_GO'));
  assert.ok(rules.includes('GOWORK_LOCAL_REPLACE'));
});

test('parses buf.yaml and buf.gen.yaml and flags missing breaking rules and unpinned plugin', () => {
  const buf = parseGoToolchainConfig(Buffer.from('version: v2\nlint:\n  use:\n    - STANDARD\n'), 'buf.yaml');
  assert.equal(buf.meta.formatId, 'buf');
  assert.ok(buf.findings.some((f) => f.rule === 'BUF_NO_BREAKING'));

  const bufgen = parseGoToolchainConfig(Buffer.from('version: v2\nplugins:\n  - remote: buf.build/protocolbuffers/go\n    out: gen/go\n'), 'buf.gen.yaml');
  assert.equal(bufgen.meta.formatId, 'bufgen');
  assert.ok(bufgen.findings.some((f) => f.rule === 'BUF_REMOTE_UNPINNED'));
});

test('view model filters, paginates, and builds audit/diff/inventory exports', () => {
  const parsed = parseGoToolchainConfig(sampleReleaser, '.goreleaser.yaml');
  const vm = new GoToolchainViewModel(parsed, '.goreleaser.yaml', sampleReleaser.length);
  assert.ok(vm.totalCount() >= 6);
  assert.ok(vm.setFilter({ kind: 'findings' }) >= 1);
  assert.ok(vm.detail(1));

  const md = buildAuditMarkdown([{ fileName: '.goreleaser.yaml', parsed }]);
  assert.ok(md.includes('GORELEASER_CGO_ENABLED'));
  const diff = buildDiffMarkdown('.goreleaser.yaml', parsed, '.golangci.yml', parseGoToolchainConfig(sampleLint, '.golangci.yml'));
  assert.ok(diff.includes('Total differences:'));
  assert.ok(buildInventoryCsv(parsed).startsWith('line,kind,scope,name,value,status'));
  assert.ok(buildInventoryMarkdown(parsed, '.goreleaser.yaml').includes('Go Toolchain Config Inventory'));
});

test('editorHtml enforces strict CSP nonce', () => {
  const html = editorHtml({ cspSource: 'vscode-webview://x', script: 's.js', styleUri: 's.css', title: '.goreleaser.yaml', nonce: 'abc123' });
  assert.ok(html.includes("default-src 'none'"));
  assert.ok(html.includes("script-src 'nonce-abc123'"));
  assert.ok(csp('vscode-webview://x', 'n1').includes("nonce-n1"));
});
