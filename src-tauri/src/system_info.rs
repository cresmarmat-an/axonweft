use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Emitter};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_std_command, resolve_executable, run_probe_command};
use crate::types::{LocalModelRecommendation, SystemHardwareInfo, WslDistroInfo};

/*
    Detect local CPU, RAM, and GPU VRAM on Windows (panic-safe with fast
    fallbacks) and compute hardware-matched Local AI coding model suggestions.
*/
pub fn detect_system_hardware() -> SystemHardwareInfo {
    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    let mut cpu_name = "Local CPU".to_string();
    let mut total_ram_gb = 16.0_f64;
    let mut gpu_name: Option<String> = None;
    let mut gpu_vram_gb: Option<f64> = None;

    #[cfg(windows)]
    {
        if let Ok(out) = run_probe_command(
            "nvidia-smi",
            &["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
            None,
            4,
        ) {
            if out.success {
                if let Some(line) = out.stdout.lines().next() {
                    let parts: Vec<&str> = line.split(',').collect();
                    if parts.len() >= 2 {
                        gpu_name = Some(parts[0].trim().to_string());
                        if let Ok(mb) = parts[1].trim().parse::<f64>() {
                            gpu_vram_gb = Some((mb / 1024.0 * 10.0).round() / 10.0);
                        }
                    }
                }
            }
        }

        let ps = r#"$cs = Get-CimInstance Win32_ComputerSystem -ErrorAction SilentlyContinue; $cpu = Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Select-Object -First 1; $gpu = Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Sort-Object AdapterRAM -Descending | Select-Object -First 1; [PSCustomObject]@{ cpu=$cpu.Name; ramGb=[math]::Round(($cs.TotalPhysicalMemory / 1GB), 1); gpu=$gpu.Name; vramGb=[math]::Round(($gpu.AdapterRAM / 1GB), 1) } | ConvertTo-Json -Compress"#;
        if let Ok(out) = run_probe_command(
            "powershell.exe",
            &["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", ps],
            None,
            6,
        ) {
            if out.success {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(out.stdout.trim()) {
                    if let Some(c) = val.get("cpu").and_then(|v| v.as_str()) {
                        if !c.trim().is_empty() {
                            cpu_name = c.trim().to_string();
                        }
                    }
                    if let Some(r) = val.get("ramGb").and_then(|v| v.as_f64()) {
                        if r > 0.5 {
                            total_ram_gb = r;
                        }
                    }
                    if gpu_name.is_none() {
                        if let Some(g) = val.get("gpu").and_then(|v| v.as_str()) {
                            if !g.trim().is_empty() {
                                gpu_name = Some(g.trim().to_string());
                            }
                        }
                    }
                    if gpu_vram_gb.is_none() {
                        if let Some(v) = val.get("vramGb").and_then(|v| v.as_f64()) {
                            if v >= 1.0 {
                                gpu_vram_gb = Some(v);
                            }
                        }
                    }
                }
            }
        }
    }

    let effective_budget_gb = gpu_vram_gb.unwrap_or(total_ram_gb * 0.45);
    let recommendations = build_local_model_recommendations(effective_budget_gb);

    SystemHardwareInfo {
        cpu_name,
        cpu_cores,
        total_ram_gb,
        gpu_name,
        gpu_vram_gb,
        recommendations,
    }
}

pub fn build_local_model_recommendations(budget_gb: f64) -> Vec<LocalModelRecommendation> {
    let catalog = [
        (
            "Qwen2.5-Coder 1.5B",
            "qwen2.5-coder:1.5b",
            "Autocomplete & Fast Checks",
            2.0,
            "1.0 GB",
            "Ultra-fast local ghost autocomplete and quick file lookups.",
        ),
        (
            "Qwen2.5-Coder 7B",
            "qwen2.5-coder:7b",
            "Daily Local Coder",
            6.0,
            "4.7 GB",
            "Strong balanced local coding model with tool calling support.",
        ),
        (
            "DeepSeek-R1 8B",
            "deepseek-r1:8b",
            "Local Reasoning",
            6.5,
            "4.9 GB",
            "Step-by-step reasoning and architecture debugging offline.",
        ),
        (
            "Qwen2.5-Coder 14B",
            "qwen2.5-coder:14b",
            "Senior Local Coder",
            11.0,
            "9.0 GB",
            "High-precision multi-file refactoring on 12GB+ VRAM GPUs.",
        ),
        (
            "Gemma 3 12B",
            "gemma3:12b",
            "General & Multimodal",
            10.0,
            "8.1 GB",
            "Clean prose, planning, and structured reviews locally.",
        ),
        (
            "Qwen2.5-Coder 32B",
            "qwen2.5-coder:32b",
            "Flagship Local",
            22.0,
            "19.8 GB",
            "Near-frontier local code generation for 24GB+ VRAM workstations.",
        ),
    ];

    catalog
        .into_iter()
        .map(|(name, tag, role, min_vram, size_label, reason)| LocalModelRecommendation {
            name: name.to_string(),
            ollama_tag: tag.to_string(),
            role: role.to_string(),
            min_vram_gb: min_vram,
            size_label: size_label.to_string(),
            fits_hardware: budget_gb >= min_vram,
            reason: reason.to_string(),
        })
        .collect()
}

/*
    Stream `ollama pull <model>` or `lms load <model>` progress back to the UI
    via `local-ai://pull-progress` events.
*/
pub fn pull_or_load_local_model(
    app: &AppHandle,
    backend: &str,
    model_name: &str,
) -> AxonResult<String> {
    let clean = model_name.trim();
    if clean.is_empty()
        || !clean
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ':' | '.' | '-' | '_' | '/'))
    {
        return Err(AxonError::InvalidInput("Invalid model identifier.".to_string()));
    }

    let (bin_name, args): (&str, Vec<&str>) = if backend == "lmstudio" {
        ("lms", vec!["load", clean])
    } else {
        ("ollama", vec!["pull", clean])
    };

    let resolved = resolve_executable(bin_name, None).ok_or_else(|| {
        AxonError::NotFound(format!(
            "`{bin_name}` CLI was not found on PATH. Install {} first.",
            if backend == "lmstudio" { "LM Studio" } else { "Ollama" }
        ))
    })?;

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args(&args);
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    configure_std_command(&mut cmd);

    let mut child = cmd.spawn()?;
    let mut last_line = String::new();
    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            let trimmed = line.trim();
            if !trimmed.is_empty() {
                last_line = trimmed.to_string();
                let _ = app.emit(
                    "local-ai://pull-progress",
                    serde_json::json!({
                        "model": clean,
                        "status": trimmed,
                    }),
                );
            }
        }
    }
    let status = child.wait()?;
    if !status.success() {
        return Err(AxonError::ProcessFailed(format!(
            "`{bin_name} {}` failed ({})",
            args.join(" "),
            last_line
        )));
    }
    Ok(format!("Model `{clean}` is ready in {bin_name}."))
}

/*
    Discover installed WSL2 Linux distributions on Windows so users can open
    Linux projects directly via `\\wsl.localhost\<distro>\home`.
*/
pub fn list_wsl_distros() -> Vec<WslDistroInfo> {
    if !cfg!(windows) {
        return Vec::new();
    }
    let Ok(out) = run_probe_command("wsl.exe", &["-l", "-q"], None, 4) else {
        return Vec::new();
    };
    if !out.success {
        return Vec::new();
    }
    let cleaned = out.stdout.replace('\0', "");
    let mut distros = Vec::new();
    for (idx, line) in cleaned.lines().enumerate() {
        let name = line.trim().trim_start_matches('*').trim();
        if name.is_empty() || name.to_ascii_lowercase().starts_with("docker-desktop") {
            continue;
        }
        distros.push(WslDistroInfo {
            name: name.to_string(),
            unc_root: format!(r"\\wsl.localhost\{name}\home"),
            is_default: idx == 0,
        });
    }
    distros
}

/*
    Capture a PNG screenshot of a screen rectangle (or primary screen when
    width/height == 0) via native Windows System.Drawing so the user or an
    agent can capture the Built-in Browser or any UI region directly into Chat.
*/
pub fn capture_screen_region_png_base64(x: i32, y: i32, width: i32, height: i32) -> AxonResult<String> {
    if !cfg!(windows) {
        return Err(AxonError::ProcessFailed(
            "Screen capture is currently supported on Windows.".to_string(),
        ));
    }

    let script = format!(
        r#"
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$x = {x}; $y = {y}; $w = {width}; $h = {height}
if ($w -le 0 -or $h -le 0) {{
  $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $x = $bounds.X; $y = $bounds.Y; $w = $bounds.Width; $h = $bounds.Height
}}
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$gfx = [System.Drawing.Graphics]::FromImage($bmp)
try {{
  $gfx.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  [Console]::Out.Write([Convert]::ToBase64String($ms.ToArray()))
  $ms.Dispose()
}} finally {{
  $gfx.Dispose()
  $bmp.Dispose()
}}
"#
    );
    let encoded = crate::voice::encode_powershell_utf16le_base64(&script);
    let out = run_probe_command(
        "powershell.exe",
        &[
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
            &encoded,
        ],
        None,
        10,
    )?;
    if !out.success || out.stdout.trim().is_empty() {
        return Err(AxonError::ProcessFailed(format!(
            "Screen capture failed: {}",
            out.stderr.trim()
        )));
    }
    Ok(out.stdout.trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_hardware_model_fit_correctly() {
        let low = build_local_model_recommendations(4.0);
        assert!(low.iter().any(|m| m.ollama_tag == "qwen2.5-coder:1.5b" && m.fits_hardware));
        assert!(low.iter().any(|m| m.ollama_tag == "qwen2.5-coder:32b" && !m.fits_hardware));

        let high = build_local_model_recommendations(24.0);
        assert!(high.iter().all(|m| m.fits_hardware));
    }
}
