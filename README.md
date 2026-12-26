<div align="center">
  <img src="assets/icons/axonweft-256.png" alt="Axonweft Logo" width="116" height="116" />

  <h1>Axonweft</h1>

  <p>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml/badge.svg" alt="Release Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/releases/latest"><img src="https://img.shields.io/github/v/release/cresmarmat-an/axonweft?label=release&color=2ea043" alt="Latest Release" /></a>
  </p>

  <p>
    One desktop app to chat, code, and run AI agent teams using your own AI tools and local models.
  </p>
</div>

---

<p align="center">
  <img src="assets/screenshots/axonweft-workspace.png" alt="Axonweft Chat and Live Preview" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-team.png" alt="Axonweft Agent Team" width="100%" />
</p>

## What Axonweft Can Do

Axonweft puts all your AI models in one fast Windows app. You can chat for daily work, write code, or let a team of AI agents work on the same project together.

- **Use any AI you already have:** Connect Claude, Antigravity, Codex, your own API keys, custom CLI tools, or offline local models (Ollama and LM Studio). If one AI hits its limit, Axonweft can switch to a backup AI automatically.
- **5 simple views at the top:** Switch in one click between **Chat** (talk and see live previews), **Code** (files, editor, and terminal), **Team** (run several AI agents together), **Flows** (draw step-by-step plans on a visual board), and **Review** (check file changes and approve edits).
- **Run a custom AI Team:** Pick built-in helpers (Architect, UI Builder, Backend Builder, Security Breaker, QA Tester) or create your own. Each agent works safely on its own branch, and you can pause, guide, or change its model while it runs, then merge the finished work.
- **Live Preview while chatting:** When AI builds a web page, SVG graphic, or diagram, see it live beside your chat and ask for quick changes.
- **Works with or without code folders:** Open any code repo, or create simple **Projects** for notes, PDFs, images, and everyday chats without needing Git.
- **Voice, screen capture, and Quick Ask:** Press `Alt+Shift+Space` from anywhere on Windows to open **Quick Ask**, talk hands-free with **Live Voice** (offline Whisper speech-to-text), draw on screenshots for AI, or attach text from another open app.
- **Built-in developer tools:** Includes a code editor with live error checks and local autocomplete, split terminals, a built-in web browser, API tester, SQLite viewer, Git branches and PR review, scheduled auto tasks, and a standalone CLI (`axonweft-cli`).
- **Private and safe by default:** Hide secrets and API keys before prompts leave your PC, turn on **Local Only** mode to block all cloud AI, undo any AI turn cleanly, and optionally approve tasks from your phone on the same Wi-Fi.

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
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1))) -Version v0.3.0 -Interactive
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
