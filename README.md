# Axonweft

Axonweft is a visual workflow builder for AI-assisted development. Design your logic visually, turn it into clear project specs, and run it locally using the command-line coding tools you already have installed.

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
Once a tagged release is published:

```powershell
scoop bucket add axonweft https://github.com/cresmarmat-an/axonweft
scoop install axonweft/axonweft
```

> Note on Windows SmartScreen: Until release binaries are signed with an Authenticode certificate, Windows Defender SmartScreen may display an unrecognized publisher prompt on first launch.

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
