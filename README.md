<h1 align="center">
<img src="./assets/icons/128x128.png" width="40"><br>
Rebox
</h1>

<p align="center">
<em>A lean desktop client for AI models — a fork of <a href="https://github.com/chatboxai/chatbox">Chatbox Community Edition</a> v1.21.1.</em>
</p>

<p align="center">
<a href="https://github.com/reproart/rebox/releases"><img alt="Releases" src="https://img.shields.io/github/v/release/reproart/rebox?include_prereleases&style=flat-square"></a>
<a href="https://github.com/reproart/rebox/actions/workflows/build.yml"><img alt="Build" src="https://img.shields.io/github/actions/workflow/status/reproart/rebox/build.yml?style=flat-square"></a>
<img alt="License" src="https://img.shields.io/badge/license-GPLv3-blue?style=flat-square">
</p>

## Why

Chatbox releases after v1.21.1 added a lot (work mode, built-in browser, accounts, points/billing)
and became heavier to use. Rebox starts from v1.21.1 and goes the other way: **remove more than we add**.

## What's different from Chatbox v1.21.1

- **No telemetry.** Google Analytics, Plausible and Sentry are removed; the "anonymous reporting" option is gone.
- **No auto-update.** The app never downloads builds from upstream servers. New versions are on the
  [Releases](https://github.com/reproart/rebox/releases) page.
- **No calls to chatboxai.app services by default:**
  - the paid "Chatbox AI" provider (login, licenses) and its onboarding chat are hidden;
  - links you attach are fetched and parsed locally instead of via `cors-proxy.chatboxai.app`;
  - "Improve network compatibility" no longer routes provider requests (and API keys) through their proxy on desktop;
  - HTML artifacts render in a local sandboxed iframe instead of `artifact-preview.chatboxai.app`;
  - remote config, remote dialogs/announcements, the online copilot marketplace and usage tracking are off;
  - built-in MCP servers proxied via `mcp.chatboxai.app` are removed (Context7 points to its own public endpoint).
- **Own identity**: name, icon, app id `io.github.reproart.rebox`, URL scheme `rebox://`, separate data folder
  (it does not touch an installed Chatbox).

Known remaining upstream dependency: model metadata for some providers (e.g. image models for OpenAI/Gemini)
is still requested from the Chatbox model manifest API. No API keys or chat content are sent there.

## Install

Download from [Releases](https://github.com/reproart/rebox/releases):

| Platform | File |
|---|---|
| Ubuntu 24.04 / Debian, x86-64 | `rebox-<version>-amd64.deb` |
| Ubuntu 24.04 / Debian, ARM64 | `rebox-<version>-arm64.deb` |
| Any Linux (portable) | `rebox-<version>-x86_64.AppImage`, `rebox-<version>-arm64.AppImage` |
| macOS Apple Silicon | `rebox-<version>-mac-arm64.dmg` |
| macOS Intel | `rebox-<version>-mac-x64.dmg` |
| Windows 10/11 x64 | `rebox-<version>-win-x64-Setup.exe` |
| Windows 11 ARM | `rebox-<version>-win-arm64-Setup.exe` (no Knowledge Base: libsql has no Windows ARM build — use the x64 installer under emulation if you need it) |

```bash
sudo apt install ./rebox-<version>-amd64.deb
```

AppImage on Ubuntu 24.04 needs `sudo apt install libfuse2t64`.

macOS builds are only ad-hoc signed (no Apple Developer ID). macOS will say the app "is damaged" or
"cannot be verified"; after copying it to Applications run `xattr -cr /Applications/Rebox.app`
(or right-click → Open).

If Rebox 0.1.4 or older quits right at launch on macOS 15.4+ (crash report: *"different Team IDs"*),
re-sign it ad-hoc without hardened runtime: `codesign --force --deep --sign - /Applications/Rebox.app`.
Builds after 0.1.4 are signed this way already.

Windows installers are not code-signed: SmartScreen shows "Windows protected your PC" → More info → Run anyway.
To sign, add a .pfx as `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` repo secrets.

For macOS, real signing + notarization works automatically once the secrets
`CSC_LINK`, `CSC_KEY_PASSWORD`, `APPLE_ID`, `APPLE_ID_PASS`, `APPLE_TEAM_ID` are added to the repo.

## Build from source

Requirements: Node.js 22, pnpm 10 (`corepack enable`).

```bash
pnpm install
pnpm run build
npx electron-builder --publish never --linux deb AppImage --x64 --arm64   # on Linux
npx electron-builder --publish never --mac dmg --arm64 --x64 -c.mac.identity=- -c.mac.hardenedRuntime=false   # on macOS (ad-hoc signed)
```

Packages are written to `release/build/`. Linux arm64 packages can be cross-built on x86-64:
`pnpm-workspace.yaml` installs native modules for all target architectures.

Development: `pnpm dev`.

## Releasing

Push a tag `v*` (e.g. `v0.1.0`). GitHub Actions builds Linux (amd64, arm64), macOS (arm64, x64) and Windows (x64, arm64)
and publishes a release with the files (notes from `.github/release-notes/<tag>.md`). Every push to `main` also builds the packages as workflow artifacts.

## License

GPLv3, same as upstream. Rebox is based on [Chatbox Community Edition](https://github.com/chatboxai/chatbox)
by its authors. "Chatbox" is their name; Rebox is not affiliated with them.
