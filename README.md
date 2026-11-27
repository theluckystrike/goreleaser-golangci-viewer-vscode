# GoReleaser & GoLint Viewer for VS Code

Inspect `.goreleaser.yaml`, `.golangci.yml`, `go.work`, `buf.yaml` and `buf.gen.yaml` files offline without running `goreleaser`, `golangci-lint`, `go` or `buf` or signing in to any cloud account. Go repositories frequently ship with `CGO_ENABLED=1` breaking cross-compilation, missing release checksums or SBOM/cosign signatures, disabled `errcheck`/`gosec` linters, `enable-all: true` linter drift, local `go.work` replace paths, or missing Buf wire-breaking rules. This extension parses those configs locally in plain JavaScript with zero network or CLI calls.

![GoReleaser & GoLint Viewer showing build targets, linters and release hygiene findings](images/screenshot.png)

## Works in VS Code, Cursor, Windsurf and VSCodium

Install from Open VSX in Cursor, Windsurf, VSCodium, Positron or any VS Code-compatible editor. Everything runs locally on your machine with no telemetry and no Go toolchain required.

## What it opens

- `.goreleaser.yaml`, `.goreleaser.yml`, `goreleaser.yaml`, `goreleaser.yml`: `builds` matrix (`goos`, `goarch`, `env` `CGO_ENABLED`, `ldflags`), `archives`, `checksum`, `signs`, `sboms`, `dockers`, and `release` policies.
- `.golangci.yml` and `.golangci.yaml`: `run.timeout`, `linters.enable`, `linters.disable`, `disable-all`, `enable-all`, and per-linter settings (`gosec`, `errcheck`, `govet`, `staticcheck`, `revive`).
- `go.work`: `go` version, `toolchain`, workspace `use` modules, and `replace` directives.
- `buf.yaml` and `buf.gen.yaml`: Buf schema version, `lint.use`, `breaking.use` wire-compatibility policies, and remote/local Protobuf codegen plugins.
- Any matching file via the Command Palette or Explorer context menu, with nothing to install and zero cloud or CLI calls.

## The free part

- Summary bar: shows format (`GoReleaser Config`, `golangci-lint Config`, `Go Workspace (go.work)`, `Buf Config (buf.yaml)`, or `Buf Codegen (buf.gen.yaml)`), line count, total entries, linters/rules, build targets, hygiene checks, and static findings.
- Entries table: lists every build target, arch/CGO setting, linter toggle, workspace module, or Buf rule with scope, value, and finding status.
- Linters & Rules view: shows enabled/disabled golangci-lint linters, Buf lint/breaking rules, and codegen plugins side by side.
- Targets & Modules view: lists GoReleaser `goos`/`goarch`/`CGO_ENABLED`, archives, checksums, signs, SBOMs, and `go.work` module entries.
- Hygiene Audit view: flags `CGO_ENABLED=1`, missing checksums or signing/SBOMs, inline release tokens, disabled core linters (`errcheck`, `govet`, `gosec`, `staticcheck`), `enable-all: true`, missing `run.timeout`, relative `go.work` replaces, and missing `buf.yaml` breaking checks.

## The Pro tools, with 1 free try

Pro adds the audit, diff and export steps: generate a Markdown Go toolchain release and lint audit for one file or a folder, compare two Go toolchain configs in Markdown, or export Markdown and CSV inventories locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Go services spread cross-compilation targets, linter matrices, multi-module workspaces and Protobuf breaking-change policies across `.goreleaser.yaml`, `.golangci.yml`, `go.work` and `buf.yaml`. Reading nested YAML makes it easy to miss an unsigned release, a disabled `gosec` check or an unpinned Buf plugin. A local viewer puts targets, linters and hygiene checks in one table.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-goreleaser-golangci-viewer/](https://vscode.zovo.one/extensions/zovo-goreleaser-golangci-viewer/), browse all Open VSX tools at [vscode.zovo.one/open-vsx/](https://vscode.zovo.one/open-vsx/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).
