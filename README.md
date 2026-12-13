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
& ([scriptblock]::Create((irm https://raw.githubusercontent.com/cresmarmat-an/axonweft/main/scripts/install.ps1))) -Version v0.1.1 -Interactive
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
