<div align="center">
  <img src="assets/icons/axonweft-256.png" alt="Axonweft Logo" width="116" height="116" />

  <h1>Axonweft</h1>

  <p>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml/badge.svg" alt="Release Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/releases/latest"><img src="https://img.shields.io/github/v/release/cresmarmat-an/axonweft?label=release&color=2ea043" alt="Latest Release" /></a>
  </p>

  <p>
    One Windows desktop app to map software visually, share one project memory across AI models, and build code with your own AI CLIs and offline local models.
  </p>
</div>

---

<p align="center">
  <img src="assets/screenshots/axonweft-canvas.png" alt="Axonweft Architecture and Multi-AI Flow Canvas" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-workspace.png" alt="Axonweft Chat and Live Preview" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-review.png" alt="Axonweft Risk-First Review and Breaking Change Guard" width="100%" />
</p>

## What Axonweft Can Do

Axonweft brings all your AI tools into one fast Windows app. Draw your software plan on a visual board, run different AI models together on the same project memory, and check every edit safely before you commit.

- **Use any AI you already have:** Connect Claude, Antigravity, Codex, your own API keys, custom CLI tools, or offline local models (Ollama and LM Studio). If one AI hits its limit, Axonweft switches to a backup AI automatically.
- **4 clean views at the top:** Switch in one click between **Canvas** (visual architecture flows and parallel AI teams), **Chat** (talk, tag files, and view live previews), **Code** (fast file tree, editor, and split terminals), and **Review** (risk-first diffs, breaking-change checks, branches, and rollback checkpoints).
- **Live Architecture and Multi-AI Canvas:** Wire nodes for planning, coding, review, race comparisons, builder/critic loops, and zero-token shell test gates. Parallel nodes run in isolated Git worktrees, only changed nodes re-run when cached, and you can set breakpoints, step node by node, or click any wire to inspect and pin its data packet.
- **Shared project memory built for large repositories:** Pin important rules and facts to your project so every AI model remembers them, with automatic warnings when linked files change. Built for massive repos with virtualized file trees, monorepo folder scoping, pre-edit caller and test impact checks, and SQL/schema breaking-change warnings.
- **Chat with Live Preview and point-and-click Inspect:** Preview web pages, SVGs, and Mermaid diagrams right beside chat, click any element on screen to ask for targeted UI fixes, or click **Draft on Canvas** to turn a chat idea into a runnable visual flow.
- **Works with or without code folders:** Open any Git repository, or create simple **Projects** for notes, PDFs, images, and everyday chats.
- **Voice, screen capture, and Quick Ask:** Press `Alt+Shift+Space` from anywhere on Windows to open **Quick Ask**, dictate hands-free with offline Whisper speech-to-text, or annotate screenshots for AI.
- **Private and safe by default:** Hide secrets and API keys before prompts leave your PC, turn on **Local Only** mode to block all cloud AI, undo any AI turn cleanly, and run automated flows headless with `axonweft-cli`.

## Installation (Windows x64)

### Option 1: Direct Setup App Download
Download the latest release from [GitHub Releases](https://github.com/cresmarmat-an/axonweft/releases):
- `Axonweft_<version>_x64-setup.exe` (Windows setup app, no admin prompt needed)
- `Axonweft_<version>_x64_en-US.msi` (MSI installer)
- `axonweft-cli-x64.exe` (Command-line runner for flows and scripts)
- `SHA256SUMS.txt` (File checksums)

### Option 2: Install via PowerShell
Downloads the latest setup app, checks its SHA-256 hash, and installs it for your user account:

```powershell
irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1 | iex
```

Install a specific version or show the setup window:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1))) -Version v0.4.0 -Interactive
```

Uninstall via PowerShell:

```powershell
irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/uninstall.ps1 | iex
```

### Option 3: Install via Scoop

```powershell
scoop bucket add axonweft https://github.com/cresmarmat-an/axonweft
scoop install axonweft/axonweft
```

> Note on Windows SmartScreen: Release installers are signed by `Cresmar Mat-an`. For local self-signed builds, you can trust the certificate once with `scripts/trust-publisher-cert.ps1`.

## Build From Source

```powershell
# Install frontend packages
npm install

# Run frontend checks, tests, and build
npm run typecheck
npm test
npm run build

# Run Rust tests
cargo test --manifest-path src-tauri/Cargo.toml

# Run desktop app in dev mode
npm run tauri dev

# Build signed Windows NSIS (.exe) and MSI (.msi) installers
npm run tauri build
```

## License

Apache-2.0. See [LICENSE](LICENSE).
