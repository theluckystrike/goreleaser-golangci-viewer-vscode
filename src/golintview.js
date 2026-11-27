'use strict';
// Offline parser and release/lint hygiene auditor for .goreleaser.yaml, .golangci.yml, go.work, buf.yaml and buf.gen.yaml.
// Pure JavaScript, zero network or CLI calls.

function detectFormat(fileName, text) {
  const base = String(fileName || '').toLowerCase();
  if (/^\.?goreleaser\.ya?ml$/i.test(base)) return 'goreleaser';
  if (/^\.golangci\.ya?ml$/i.test(base)) return 'golangci';
  if (/^go\.work$/i.test(base)) return 'gowork';
  if (/^buf\.gen\.yaml$/i.test(base)) return 'bufgen';
  if (/^buf\.yaml$/i.test(base)) return 'buf';
  if (/^\s*use\s*(\(|[^\n]+)/m.test(text) && /^\s*go\s+1\.\d+/m.test(text)) return 'gowork';
  if (/^\s*linters\s*:/m.test(text)) return 'golangci';
  if (/^\s*plugins\s*:/m.test(text) && /remote:|local:/m.test(text)) return 'bufgen';
  if (/^\s*breaking\s*:/m.test(text) || /^\s*lint\s*:/m.test(text)) return 'buf';
  return 'goreleaser';
}

const FORMAT_LABELS = {
  goreleaser: 'GoReleaser Config (.goreleaser.yaml)',
  golangci: 'golangci-lint Config (.golangci.yml)',
  gowork: 'Go Workspace (go.work)',
  buf: 'Buf Schema Config (buf.yaml)',
  bufgen: 'Buf Codegen Config (buf.gen.yaml)',
};

function parseYamlEntries(text) {
  const lines = text.split(/\r?\n/);
  const entries = [];
  const stack = [];
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = raw.match(/^\s*/)[0].length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();

    const listKv = trimmed.match(/^-\s+([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (listKv) {
      const parent = stack.map((s) => s.key).join('.') || 'root';
      const key = listKv[1];
      const val = listKv[2].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim();
      const fullPath = `${parent}.${key}`;
      if (!val) {
        stack.push({ indent: indent + 2, key });
      } else {
        entries.push({ path: fullPath, key, value: val, line: i + 1, raw: trimmed, isList: true });
      }
      continue;
    }

    const listMatch = trimmed.match(/^-\s+(.*)$/);
    if (listMatch) {
      const parent = stack.map((s) => s.key).join('.') || 'root';
      const val = listMatch[1].replace(/\s+#.*$/, '').replace(/^["']|["']$/g, '').trim();
      entries.push({ path: `${parent}[]`, key: stack.length ? stack[stack.length - 1].key : 'item', value: val, line: i + 1, raw: trimmed, isList: true });
      continue;
    }

    const kvMatch = trimmed.match(/^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!kvMatch) continue;
    const key = kvMatch[1];
    let val = kvMatch[2].replace(/\s+#.*$/, '').trim();
    const fullPath = stack.length ? `${stack.map((s) => s.key).join('.')}.${key}` : key;
    if (!val) {
      stack.push({ indent, key });
      continue;
    }
    if (val.startsWith('[') && val.endsWith(']')) {
      const items = val.slice(1, -1).split(',').map((x) => x.trim().replace(/^["']|["']$/g, '')).filter(Boolean);
      entries.push({ path: fullPath, key, value: items.join(', '), items, line: i + 1, raw: trimmed, isList: false });
      continue;
    }
    val = val.replace(/^["']|["']$/g, '');
    entries.push({ path: fullPath, key, value: val, line: i + 1, raw: trimmed, isList: false });
  }
  return entries;
}

const CORE_LINTERS = new Set(['errcheck', 'govet', 'gosec', 'staticcheck', 'ineffassign']);

function isSecretKey(k) {
  return /(token|password|secret|api_key|apikey|signing_key|private_key)/i.test(k);
}

function looksHardcodedSecret(val) {
  const s = String(val == null ? '' : val).trim();
  if (!s || s === 'false' || s === 'true' || s === 'null') return false;
  if (/\{\{\s*\.Env\.|\$\{?[A-Z0-9_]+\}?/i.test(s)) return false;
  return s.length >= 8;
}

function parseGoToolchainConfig(buf, fileName = '.goreleaser.yaml') {
  const text = Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf || '');
  const lines = text.split(/\r?\n/);
  const format = detectFormat(fileName, text);

  const rows = [];
  const linterItems = [];
  const targetItems = [];
  const hygieneItems = [];
  const findings = [];
  let rowIdx = 0;

  function addFinding(rule, severity, target, message, line) {
    findings.push({ rule, severity, target, message, line });
    hygieneItems.push({ line, check: rule, target, status: severity, detail: message });
  }

  function addRow({ line, name, scope, kind, badge, value, raw, attrs = {}, rowFindings = [] }) {
    rowIdx += 1;
    const errCount = rowFindings.filter((f) => f.severity === 'error').length;
    const warnCount = rowFindings.filter((f) => f.severity === 'warning').length;
    const risk = errCount > 0 ? 'error' : warnCount > 0 ? 'warning' : 'ok';
    rows.push({
      index: rowIdx,
      line: line || 1,
      name,
      scope: scope || format,
      kind,
      badge: badge || kind,
      value: String(value == null ? '' : value),
      security: risk,
      risk,
      errorCount: errCount,
      warningCount: warnCount,
      raw: raw || `${name}: ${value}`,
      attrs,
      findings: rowFindings,
    });
  }

  if (format === 'goreleaser') {
    const entries = parseYamlEntries(text);
    const hasChecksum = entries.some((e) => /^checksum\b/i.test(e.path) && !(/^checksum\.disable$/i.test(e.path) && /^true$/i.test(e.value)));
    const hasSignOrSbom = entries.some((e) => /^(signs|sboms)\b/i.test(e.path));

    for (const e of entries) {
      const localFindings = [];
      const valDisplay = isSecretKey(e.key) && looksHardcodedSecret(e.value) ? '[REDACTED]' : e.value;

      if (/CGO_ENABLED=1/i.test(e.value)) {
        const f = { rule: 'GORELEASER_CGO_ENABLED', severity: 'warning', target: e.path, message: 'CGO_ENABLED=1 breaks portable cross-compilation; set CGO_ENABLED=0 for static binaries.', line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }
      if (/^checksum\.disable$/i.test(e.path) && /^true$/i.test(e.value)) {
        const f = { rule: 'GORELEASER_NO_CHECKSUM', severity: 'warning', target: e.path, message: 'Release checksum generation is disabled; enable checksums for artifact verification.', line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }
      if (isSecretKey(e.key) && looksHardcodedSecret(e.value)) {
        const f = { rule: 'GORELEASER_INLINE_SECRET', severity: 'error', target: e.path, message: 'Hardcoded secret or token in GoReleaser config; reference {{ .Env.VAR }} instead.', line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }

      const isTarget = /^(builds|archives|dockers|brews|nfpms|checksum|signs|sboms|release)/i.test(e.path);
      if (isTarget) {
        const group = e.path.split('.')[0];
        targetItems.push({ line: e.line, group, name: e.path, value: valDisplay, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'GoReleaser build / release option' });
        addRow({ line: e.line, name: e.path, scope: group, kind: 'target', badge: 'Build', value: valDisplay, raw: e.raw, attrs: { path: e.path, value: valDisplay }, rowFindings: localFindings });
      } else {
        linterItems.push({ line: e.line, group: 'Release', name: e.path, value: valDisplay, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'GoReleaser top-level setting' });
        addRow({ line: e.line, name: e.path, scope: 'config', kind: 'linter', badge: 'Config', value: valDisplay, raw: e.raw, attrs: { path: e.path, value: valDisplay }, rowFindings: localFindings });
      }
    }

    if (!hasChecksum) {
      addFinding('GORELEASER_NO_CHECKSUM', 'warning', 'checksum', 'No checksum section configured; publish SHA256 checksums with releases.', 1);
    }
    if (!hasSignOrSbom) {
      addFinding('GORELEASER_NO_SIGN_SBOM', 'warning', 'signs/sboms', 'Neither signs nor sboms is configured; add cosign signatures or Syft SBOMs for supply-chain trust.', 1);
    }
  } else if (format === 'golangci') {
    const entries = parseYamlEntries(text);
    const hasTimeout = entries.some((e) => /^run\.timeout$/i.test(e.path));
    const disableAll = entries.some((e) => /^linters\.disable-all$/i.test(e.path) && /^true$/i.test(e.value));
    const enabledLinters = entries.filter((e) => /^linters\.enable\[\]$/.test(e.path)).map((e) => e.value);

    if (!hasTimeout) {
      addFinding('GOLANGCI_NO_TIMEOUT', 'warning', 'run.timeout', 'No run.timeout specified in .golangci.yml; CI runs may hit the 1m default.', 1);
    }
    if (disableAll && enabledLinters.length === 0) {
      addFinding('GOLANGCI_DISABLE_ALL_EMPTY', 'error', 'linters.disable-all', 'disable-all is true with no linters enabled.', 1);
    }

    for (const e of entries) {
      const localFindings = [];
      if (/^linters\.enable-all$/i.test(e.path) && /^true$/i.test(e.value)) {
        const f = { rule: 'GOLANGCI_ENABLE_ALL', severity: 'warning', target: e.path, message: 'enable-all: true can break CI whenever golangci-lint adds new linters.', line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }
      if (/^linters\.disable\[\]$/i.test(e.path) && CORE_LINTERS.has(e.value.toLowerCase())) {
        const f = { rule: 'GOLANGCI_CORE_DISABLED', severity: 'error', target: e.value, message: `Core safety linter "${e.value}" is explicitly disabled.`, line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }

      const isLinter = /^linters/i.test(e.path);
      if (isLinter) {
        const group = /^linters\.enable/i.test(e.path) ? 'Enabled' : /^linters\.disable/i.test(e.path) ? 'Disabled' : 'Linter';
        linterItems.push({ line: e.line, group, name: e.path, value: e.value, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'golangci-lint rule' });
        addRow({ line: e.line, name: e.path, scope: group.toLowerCase(), kind: 'linter', badge: group, value: e.value, raw: e.raw, attrs: { path: e.path, value: e.value }, rowFindings: localFindings });
      } else {
        targetItems.push({ line: e.line, group: e.path.split('.')[0], name: e.path, value: e.value, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'golangci-lint runner / issue setting' });
        addRow({ line: e.line, name: e.path, scope: 'runner', kind: 'target', badge: 'Runner', value: e.value, raw: e.raw, attrs: { path: e.path, value: e.value }, rowFindings: localFindings });
      }
    }
  } else if (format === 'gowork') {
    let block = '';
    for (let i = 0; i < lines.length; i += 1) {
      const line = i + 1;
      const trimmed = lines[i].replace(/\/\/.*$/, '').trim();
      if (!trimmed) continue;
      if (trimmed === ')') { block = ''; continue; }

      const goMatch = trimmed.match(/^go\s+(\d+\.\d+(?:\.\d+)?)$/);
      if (goMatch) {
        const ver = goMatch[1];
        const parts = ver.split('.').map(Number);
        const localFindings = [];
        if (parts[0] === 1 && parts[1] < 21) {
          const f = { rule: 'GOWORK_OLD_GO', severity: 'warning', target: `go ${ver}`, message: `Go ${ver} is older than 1.21; upgrade workspace Go version.`, line };
          localFindings.push(f);
          addFinding(f.rule, f.severity, f.target, f.message, line);
        }
        targetItems.push({ line, group: 'Toolchain', name: 'go', value: ver, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'Go workspace version' });
        addRow({ line, name: 'go', scope: 'workspace', kind: 'target', badge: 'Go', value: ver, raw: trimmed, attrs: { version: ver }, rowFindings: localFindings });
        continue;
      }

      const tcMatch = trimmed.match(/^toolchain\s+(\S+)$/);
      if (tcMatch) {
        targetItems.push({ line, group: 'Toolchain', name: 'toolchain', value: tcMatch[1], status: 'ok', detail: 'Pinned Go toolchain' });
        addRow({ line, name: 'toolchain', scope: 'workspace', kind: 'target', badge: 'Toolchain', value: tcMatch[1], raw: trimmed, attrs: { toolchain: tcMatch[1] } });
        continue;
      }

      if (/^use\s*\($/.test(trimmed)) { block = 'use'; continue; }
      if (/^replace\s*\($/.test(trimmed)) { block = 'replace'; continue; }

      const useInline = trimmed.match(/^use\s+(\S+)$/);
      if (useInline || block === 'use') {
        const mod = useInline ? useInline[1] : trimmed.split(/\s+/)[0];
        targetItems.push({ line, group: 'Module', name: 'use', value: mod, status: 'ok', detail: 'Workspace member module' });
        addRow({ line, name: `use:${mod}`, scope: 'use', kind: 'target', badge: 'Module', value: mod, raw: trimmed, attrs: { module: mod } });
        continue;
      }

      const repInline = trimmed.match(/^replace\s+(.+)$/);
      if (repInline || block === 'replace') {
        const body = repInline ? repInline[1] : trimmed;
        const localFindings = [];
        if (/=>\s*\.\.\//.test(body)) {
          const f = { rule: 'GOWORK_LOCAL_REPLACE', severity: 'warning', target: body, message: 'Relative parent replace (../) in go.work can fail in CI or outside local checkout.', line };
          localFindings.push(f);
          addFinding(f.rule, f.severity, f.target, f.message, line);
        }
        linterItems.push({ line, group: 'Replace', name: 'replace', value: body, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'Go workspace replace directive' });
        addRow({ line, name: 'replace', scope: 'replace', kind: 'linter', badge: 'Replace', value: body, raw: trimmed, attrs: { directive: body }, rowFindings: localFindings });
      }
    }
  } else {
    // buf.yaml and buf.gen.yaml
    const entries = parseYamlEntries(text);
    if (format === 'buf') {
      const hasBreaking = entries.some((e) => /^breaking\.use/i.test(e.path));
      if (!hasBreaking) {
        addFinding('BUF_NO_BREAKING', 'warning', 'breaking.use', 'buf.yaml has no breaking.use rules; wire-breaking Protobuf changes will not be caught.', 1);
      }
    }
    for (const e of entries) {
      const localFindings = [];
      if (format === 'bufgen' && /^plugins\.remote$/i.test(e.path) && !/:v?\d+/i.test(e.value)) {
        const f = { rule: 'BUF_REMOTE_UNPINNED', severity: 'warning', target: e.value, message: 'Remote Buf plugin is not pinned to an explicit version tag (:vX.Y.Z).', line: e.line };
        localFindings.push(f);
        addFinding(f.rule, f.severity, f.target, f.message, e.line);
      }
      const isRule = /^(lint|breaking|plugins)/i.test(e.path);
      if (isRule) {
        const group = e.path.split('.')[0];
        linterItems.push({ line: e.line, group, name: e.path, value: e.value, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'Buf Protobuf rule / plugin' });
        addRow({ line: e.line, name: e.path, scope: group, kind: 'linter', badge: 'Buf', value: e.value, raw: e.raw, attrs: { path: e.path, value: e.value }, rowFindings: localFindings });
      } else {
        targetItems.push({ line: e.line, group: 'Buf', name: e.path, value: e.value, status: localFindings[0] ? localFindings[0].severity : 'ok', detail: 'Buf workspace setting' });
        addRow({ line: e.line, name: e.path, scope: 'buf', kind: 'target', badge: 'Config', value: e.value, raw: e.raw, attrs: { path: e.path, value: e.value }, rowFindings: localFindings });
      }
    }
  }

  if (!hygieneItems.length) {
    hygieneItems.push({ line: 1, check: 'GO_TOOLCHAIN_BASELINE', target: fileName, status: 'ok', detail: 'No static release, linter or Protobuf issues flagged.' });
  }

  const findingErrors = findings.filter((f) => f.severity === 'error').length;
  const findingWarnings = findings.filter((f) => f.severity === 'warning').length;

  return {
    meta: { format: FORMAT_LABELS[format] || format, formatId: format },
    totalLines: lines.length,
    rows,
    linterItems,
    targetItems,
    hygieneItems,
    findings,
    stats: {
      rowCount: rows.length,
      linterCount: linterItems.length,
      targetCount: targetItems.length,
      hygieneCount: hygieneItems.length,
      findingErrors,
      findingWarnings,
    },
  };
}

function buildAuditMarkdown(entries) {
  const out = ['# Go Toolchain Release & Lint Audit', ''];
  let totalErrors = 0;
  let totalWarnings = 0;
  for (const e of entries) {
    totalErrors += e.parsed.stats.findingErrors;
    totalWarnings += e.parsed.stats.findingWarnings;
  }
  out.push(`- **Files audited:** ${entries.length}`);
  out.push(`- **Errors:** ${totalErrors}`);
  out.push(`- **Warnings:** ${totalWarnings}`, '');

  for (const e of entries) {
    const p = e.parsed;
    out.push(`## ${e.fileName} (${p.meta.format})`, '');
    out.push(`Entries: ${p.stats.rowCount} | Linters/Rules: ${p.stats.linterCount} | Targets/Modules: ${p.stats.targetCount} | Findings: ${p.findings.length}`, '');
    if (p.findings.length) {
      out.push('| Line | Severity | Rule | Target | Message |');
      out.push('|---:|---|---|---|---|');
      for (const f of p.findings) {
        out.push(`| ${f.line} | ${f.severity.toUpperCase()} | \`${f.rule}\` | \`${f.target}\` | ${f.message} |`);
      }
      out.push('');
    } else {
      out.push('No static findings.', '');
    }
  }
  return out.join('\n');
}

function buildDiffMarkdown(leftName, leftParsed, rightName, rightParsed) {
  const leftMap = new Map(leftParsed.rows.map((r) => [`${r.name}#${r.index}`, `${r.name}=${r.value}`]));
  const rightMap = new Map(rightParsed.rows.map((r) => [`${r.name}#${r.index}`, `${r.name}=${r.value}`]));
  const leftByKey = new Map();
  const rightByKey = new Map();
  for (const r of leftParsed.rows) leftByKey.set(r.name, leftByKey.has(r.name) ? `${leftByKey.get(r.name)}, ${r.value}` : r.value);
  for (const r of rightParsed.rows) rightByKey.set(r.name, rightByKey.has(r.name) ? `${rightByKey.get(r.name)}, ${r.value}` : r.value);
  void leftMap; void rightMap;

  const keys = Array.from(new Set([...leftByKey.keys(), ...rightByKey.keys()])).sort();
  const out = [
    `# Go Toolchain Config Diff: ${leftName} vs ${rightName}`,
    '',
    `| Key | ${leftName} | ${rightName} | Change |`,
    '|---|---|---|---|',
  ];
  let changes = 0;
  for (const k of keys) {
    const a = leftByKey.has(k) ? leftByKey.get(k) : '—';
    const b = rightByKey.has(k) ? rightByKey.get(k) : '—';
    if (a === b) continue;
    changes += 1;
    const kind = !leftByKey.has(k) ? 'Added' : !rightByKey.has(k) ? 'Removed' : 'Changed';
    out.push(`| \`${k}\` | \`${a}\` | \`${b}\` | ${kind} |`);
  }
  if (!changes) out.push('| *(none)* | — | — | Identical |');
  out.push('', `Total differences: ${changes}`);
  return out.join('\n');
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildInventoryCsv(parsed) {
  const lines = ['line,kind,scope,name,value,status'];
  for (const r of parsed.rows) {
    lines.push([r.line, r.kind, r.scope, r.name, r.value, r.risk].map(csvCell).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function buildInventoryMarkdown(parsed, fileName) {
  const out = [
    `# Go Toolchain Config Inventory: ${fileName}`,
    '',
    `Format: **${parsed.meta.format}** · Entries: ${parsed.stats.rowCount} · Findings: ${parsed.findings.length}`,
    '',
    '| Line | Type | Scope | Key | Value | Status |',
    '|---:|---|---|---|---|---|',
  ];
  for (const r of parsed.rows) {
    out.push(`| ${r.line} | ${r.badge} | ${r.scope} | \`${r.name}\` | \`${r.value}\` | ${r.risk} |`);
  }
  return `${out.join('\n')}\n`;
}

module.exports = {
  parseGoToolchainConfig,
  buildAuditMarkdown,
  buildDiffMarkdown,
  buildInventoryCsv,
  buildInventoryMarkdown,
};
