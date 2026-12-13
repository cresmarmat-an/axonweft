<div align="center">
  <img src="assets/icons/axonweft-256.png" alt="Axonweft Logo" width="116" height="116" />

  <h1>Axonweft</h1>

  <p>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/ci.yml/badge.svg" alt="CI Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml"><img src="https://github.com/cresmarmat-an/axonweft/actions/workflows/release.yml/badge.svg" alt="Release Status" /></a>
    <a href="https://github.com/cresmarmat-an/axonweft/releases/latest"><img src="https://img.shields.io/github/v/release/cresmarmat-an/axonweft?label=release&color=2ea043" alt="Latest Release" /></a>
  </p>

  <p>
    Visual workflow studio and local coding harness for AI-assisted software engineering on Windows.
  </p>
</div>

---

Axonweft lets you design software architecture on an interactive node canvas, compile deterministic project specifications, and execute them locally through the command-line coding agents you already use.

## Highlights

- **Universal Customizable Nodes:** Create nodes with any number of named input and output plugs (`0..8`), custom tags, attached workspace files, per-node model routing, and optional verify commands.
- **Comprehensive Multi-Session Chat:** Manage multiple renameable chat tabs, pin skills/files/nodes with `+` or `@`, trigger `/` slash commands, inspect collapsible thought and tool-execution traces, and monitor live context window plus 5-hour and weekly quota usage.
- **Advanced File Explorer & Code Editor:** Create files and folders inside any directory, rename files and folders inline, duplicate files, search across the repository, review Git diffs, stage/commit changes, and edit files in a dedicated dockable editor panel.
- **Built-In Multi-Tab Browser:** Browse documentation and localhost previews natively via WebView2 with per-tab page zoom (`25%` to `300%`), responsive viewport resizing, and an HTTP page inspector.
- **Integrated Terminal, Background Tasks & MCP Bridge:** Run multiple renameable PTY terminals, manage long-running background tasks with live logs, load local and host CLI skills, and expose built-in browser/terminal/task tools over MCP.
- **Flexible Docking & Appearance Customization:** Drag-and-drop panels across dock zones, expand any panel full-width, zoom the UI (`Ctrl + + / - / 0`), and customize themes, accents, fonts, radius, and density in Settings.

## Installation (Windows x64)

### Option 1: Direct Setup App Download
Download the latest installer from [GitHub Releases](https://github.com/cresmarmat-an/axonweft/releases):
- `Axonweft_<version>_x64-setup.exe` (NSIS per-user setup, no admin prompt required)
- `Axonweft_<version>_x64_en-US.msi` (MSI installer)
- `SHA256SUMS.txt` (release checksums)

### Option 2: Install via PowerShell Command
Downloads the latest setup executable from GitHub Releases, verifies its SHA-256 digest against `SHA256SUMS.txt`, and runs a silent per-user install:

```powershell
irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1 | iex
```

To install a specific version or run the interactive setup wizard:

```powershell
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1))) -Version v0.1.0 -Interactive
```

To uninstall via PowerShell:

```powershell
irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/uninstall.ps1 | iex
```

### Option 3: Install via Scoop

```powershell
scoop bucket add axonweft https://github.com/cresmarmat-an/axonweft
scoop install axonweft/axonweft
```

> Note on Windows SmartScreen: Release installers are signed with publisher metadata (`Cresmar Mat-an`). If using a local self-signed build, you can trust the publisher certificate once using `scripts/trust-publisher-cert.ps1`.

## Development & Building Installers Locally

```powershell
# Install frontend dependencies
npm install

# Run frontend typecheck, unit tests, and production bundle
npm run typecheck
npm test
npm run build

# Run Rust unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Launch Tauri desktop app in development
npm run tauri dev

# Build local Windows NSIS (.exe) and MSI (.msi) setup installers
npm run tauri build
```

## License

Apache-2.0. See [LICENSE](LICENSE).
