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
  <img src="assets/screenshots/axonweft-workspace.png" alt="Axonweft 4-Zone Studio Workspace" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-canvas.png" alt="Axonweft Multi-AI Architecture Canvas" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-memory.png" alt="Axonweft Visual Project Memory Graph" width="100%" />
</p>

<p align="center">
  <img src="assets/screenshots/axonweft-team.png" alt="Axonweft Custom AI Teams and Agents" width="100%" />
</p>

## What Axonweft Can Do

Axonweft puts all your AI coding tools into one fast Windows app. Map your software plan on a visual board, run custom AI teams on isolated Git branches, and keep every model on the same project memory.

- **Use any AI you already have:** Connect Claude, Antigravity, Codex, API keys, custom CLI tools, or offline local models (Ollama and LM Studio). Live usage limits update automatically in the status bar, and when an AI hits its limit, Axonweft prompts you to switch models and continue where it stopped.
- **Permanent visual Canvas and 4-zone workspace:** Your **Canvas** stays at the center while you arrange **Files**, **Code**, **Terminal**, **Chat**, **Teams**, **Browser**, and **Memory** around an adjustable 4-zone dock. Drawers float smoothly over your workspace without squeezing open panels.
- **Build custom AI Teams and Agents:** Create reusable agents with their own instructions and preferred AI models, group them into custom teams, and assign them to Canvas stages or Chat. Parallel agents run safely in isolated Git worktrees.
- **Interconnected visual Project Memory:** Tag actual code files, diagrams, and images in **Memory** to see an interactive graph connecting decisions, rules, shared tasks, files, images, custom agents, and the exact AI models that edited each file.
- **Live Canvas orchestration and Chat tracking:** Wire stages for planning, coding, builder/critic review, model races, and zero-token shell test gates. In Chat, see which AI model ran every thought, tool step, and reply, preview web pages and diagrams live beside Chat, and inspect Git changes directly inside Files.
- **Voice input and safe local controls:** Dictate with your microphone using offline speech-to-text, hide secrets before prompts leave your PC, turn on **Local Only** mode to block cloud AI, undo any AI turn cleanly, and run automated flows headless with `axonweft-cli`.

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
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1))) -Version v0.4.4 -Interactive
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
