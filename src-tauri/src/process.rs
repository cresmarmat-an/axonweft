use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use regex::Regex;
use crate::error::{AxonError, AxonResult};

#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone)]
pub struct ResolvedCommand {
    pub program: PathBuf,
    pub prefix_args: Vec<String>,
    pub display_path: String,
}

#[derive(Debug, Clone)]
pub struct ProbeOutput {
    pub success: bool,
    pub stdout: String,
    pub stderr: String,
    pub exit_code: Option<i32>,
}

/*
    Apply Windows CREATE_NO_WINDOW flag to prevent console window flashes when
    spawning background agent CLIs or git probes from the desktop GUI.
*/
pub fn configure_std_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

pub fn configure_tokio_command(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    {
        let _ = cmd;
    }
}

/*
    Resolve a CLI binary path across custom overrides, PATH, and standard Windows
    user bin directories. When a Windows npm .cmd shim is found, parse its target
    node script so we launch node.exe directly without cmd.exe /C quoting hazards.
*/
pub fn resolve_executable(binary_name: &str, custom_override: Option<&str>) -> Option<ResolvedCommand> {
    let candidate = if let Some(override_path) = custom_override.map(str::trim).filter(|s| !s.is_empty()) {
        let path = PathBuf::from(override_path);
        if path.exists() {
            Some(path)
        } else {
            which::which(override_path).ok()
        }
    } else {
        locate_binary_on_host(binary_name)
    }?;

    if let Some(unwrapped) = unwrap_windows_cmd_shim(&candidate) {
        return Some(unwrapped);
    }

    Some(ResolvedCommand {
        display_path: candidate.display().to_string(),
        program: candidate,
        prefix_args: Vec::new(),
    })
}

fn locate_binary_on_host(binary_name: &str) -> Option<PathBuf> {
    if let Ok(found) = which::which(binary_name) {
        return Some(found);
    }

    let mut extra_dirs = Vec::new();
    if let Some(home) = dirs::home_dir() {
        extra_dirs.push(home.join(".local").join("bin"));
        extra_dirs.push(home.join(".cargo").join("bin"));
        extra_dirs.push(home.join(".gemini").join("bin"));
        extra_dirs.push(home.join(".bun").join("bin"));
        extra_dirs.push(home.join(".volta").join("bin"));
        extra_dirs.push(home.join("scoop").join("shims"));
    }
    if let Some(config) = dirs::config_dir() {
        extra_dirs.push(config.join("npm"));
    }
    if let Some(local_data) = dirs::data_local_dir() {
        extra_dirs.push(local_data.join("pnpm"));
        extra_dirs.push(local_data.join("Programs"));
    }

    let extensions: &[&str] = if cfg!(windows) {
        &["exe", "cmd", "bat", ""]
    } else {
        &[""]
    };

    for dir in extra_dirs {
        for ext in extensions {
            let file_name = if ext.is_empty() {
                binary_name.to_string()
            } else {
                format!("{binary_name}.{ext}")
            };
            let candidate = dir.join(file_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    None
}

/*
    Parse standard npm-generated .cmd shims (e.g. codex.cmd, gemini.cmd) to
    extract the underlying JS entrypoint and invoke node.exe directly.
*/
pub fn unwrap_windows_cmd_shim(shim_path: &Path) -> Option<ResolvedCommand> {
    let ext = shim_path.extension()?.to_str()?.to_ascii_lowercase();
    if ext != "cmd" && ext != "bat" {
        return None;
    }

    let body = std::fs::read_to_string(shim_path).ok()?;
    let pattern = Regex::new(r#"(?i)(?:%~dp0|%dp0%)[\\/]([^\s"']+\.(?:m?js|cjs))"#).ok()?;
    let caps = pattern.captures(&body)?;
    let rel_script = caps.get(1)?.as_str().replace('/', "\\");
    let shim_dir = shim_path.parent()?;
    let script_path = shim_dir.join(rel_script);
    if !script_path.is_file() {
        return None;
    }

    let node_bin = which::which("node")
        .ok()
        .or_else(|| {
            let default_node = PathBuf::from(r"C:\Program Files\nodejs\node.exe");
            default_node.is_file().then_some(default_node)
        })?;

    Some(ResolvedCommand {
        program: node_bin,
        prefix_args: vec![script_path.display().to_string()],
        display_path: shim_path.display().to_string(),
    })
}

/*
    Execute a short, non-interactive probe command (such as --version or auth status)
    with Stdio::null() stdin and a hard wall-clock timeout so interactive CLIs cannot hang.
*/
pub fn run_probe_command(
    binary: &str,
    args: &[&str],
    cwd: Option<&Path>,
    timeout_secs: u64,
) -> AxonResult<ProbeOutput> {
    let resolved = resolve_executable(binary, None)
        .ok_or_else(|| AxonError::NotFound(format!("Binary not found: {binary}")))?;
    run_probe_resolved(&resolved, args, cwd, timeout_secs, &[])
}

pub fn run_probe_resolved(
    resolved: &ResolvedCommand,
    args: &[&str],
    cwd: Option<&Path>,
    timeout_secs: u64,
    removed_env_vars: &[&str],
) -> AxonResult<ProbeOutput> {
    run_probe_resolved_with_env(resolved, args, cwd, timeout_secs, removed_env_vars, &[])
}

/*
    Execute a non-interactive CLI probe while draining stdout and stderr on
    dedicated reader threads so Windows' 4KB anonymous pipe buffer can never
    deadlock verbose outputs (such as `models` catalogs). Assigns the child to
    a kill-on-close Job Object so timeouts cleanly tear down the entire tree.
*/
pub fn run_probe_resolved_with_env(
    resolved: &ResolvedCommand,
    args: &[&str],
    cwd: Option<&Path>,
    timeout_secs: u64,
    removed_env_vars: &[&str],
    extra_env_vars: &[(&str, &str)],
) -> AxonResult<ProbeOutput> {
    use std::io::Read;

    let mut cmd = Command::new(&resolved.program);
    cmd.args(&resolved.prefix_args);
    cmd.args(args);
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::piped());
    configure_std_command(&mut cmd);

    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    for env_var in removed_env_vars {
        cmd.env_remove(env_var);
    }
    for (k, v) in extra_env_vars {
        if !k.trim().is_empty() {
            cmd.env(k.trim(), v);
        }
    }

    let job = JobProcessHandle::new_kill_on_close();
    let mut child = cmd.spawn()?;
    job.assign_pid(child.id());

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs.max(1));

    loop {
        match child.try_wait()? {
            Some(status) => {
                let stdout_bytes = stdout_handle
                    .and_then(|h| h.join().ok())
                    .unwrap_or_default();
                let stderr_bytes = stderr_handle
                    .and_then(|h| h.join().ok())
                    .unwrap_or_default();
                return Ok(ProbeOutput {
                    success: status.success(),
                    stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
                    stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
                    exit_code: status.code(),
                });
            }
            None => {
                if Instant::now() >= deadline {
                    job.terminate_tree();
                    let _ = child.kill();
                    let _ = child.wait();
                    if let Some(h) = stdout_handle {
                        let _ = h.join();
                    }
                    if let Some(h) = stderr_handle {
                        let _ = h.join();
                    }
                    return Err(AxonError::ProcessFailed(format!(
                        "Probe timed out after {timeout_secs}s: {}",
                        resolved.display_path
                    )));
                }
                std::thread::sleep(Duration::from_millis(20));
            }
        }
    }
}

/*
    RAII wrapper over a Windows Job Object configured with
    JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE so canceling a run or crashing the app
    deterministically terminates the entire child process tree.
*/
#[derive(Clone)]
pub struct JobProcessHandle {
    #[cfg(windows)]
    inner: Arc<Mutex<Option<isize>>>,
    #[cfg(not(windows))]
    inner: Arc<Mutex<Option<u32>>>,
}

impl JobProcessHandle {
    pub fn new_kill_on_close() -> Self {
        #[cfg(windows)]
        {
            use windows_sys::Win32::System::JobObjects::{
                CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
                JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
            };

            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() {
                    return Self {
                        inner: Arc::new(Mutex::new(None)),
                    };
                }

                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    (&mut info as *mut JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                );
                if ok == 0 {
                    windows_sys::Win32::Foundation::CloseHandle(handle);
                    return Self {
                        inner: Arc::new(Mutex::new(None)),
                    };
                }

                Self {
                    inner: Arc::new(Mutex::new(Some(handle as isize))),
                }
            }
        }

        #[cfg(not(windows))]
        {
            Self {
                inner: Arc::new(Mutex::new(None)),
            }
        }
    }

    pub fn assign_pid(&self, pid: u32) {
        #[cfg(windows)]
        {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
            use windows_sys::Win32::System::Threading::{
                OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
            };

            let Ok(guard) = self.inner.lock() else {
                return;
            };
            let Some(job_raw) = *guard else {
                return;
            };

            unsafe {
                let proc_handle = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if !proc_handle.is_null() {
                    let _ = AssignProcessToJobObject(job_raw as *mut _, proc_handle);
                    CloseHandle(proc_handle);
                }
            }
        }

        #[cfg(not(windows))]
        {
            if let Ok(mut guard) = self.inner.lock() {
                *guard = Some(pid);
            }
        }
    }

    pub fn terminate_tree(&self) {
        #[cfg(windows)]
        {
            use windows_sys::Win32::Foundation::CloseHandle;
            use windows_sys::Win32::System::JobObjects::TerminateJobObject;

            if let Ok(mut guard) = self.inner.lock() {
                if let Some(job_raw) = guard.take() {
                    unsafe {
                        let _ = TerminateJobObject(job_raw as *mut _, 1);
                        let _ = CloseHandle(job_raw as *mut _);
                    }
                }
            }
        }

        #[cfg(not(windows))]
        {
            let _ = &self.inner;
        }
    }
}

impl Drop for JobProcessHandle {
    fn drop(&mut self) {
        #[cfg(windows)]
        {
            if Arc::strong_count(&self.inner) == 1 {
                use windows_sys::Win32::Foundation::CloseHandle;
                if let Ok(mut guard) = self.inner.lock() {
                    if let Some(job_raw) = guard.take() {
                        unsafe {
                            let _ = CloseHandle(job_raw as *mut _);
                        }
                    }
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn unwraps_npm_cmd_shim_to_node_entrypoint() {
        let dir = tempdir().expect("tempdir");
        let pkg_dir = dir.path().join("node_modules").join("demo");
        std::fs::create_dir_all(&pkg_dir).expect("mkdir");
        let script = pkg_dir.join("cli.js");
        std::fs::write(&script, "console.log('ok');").expect("write script");

        let shim = dir.path().join("demo.cmd");
        std::fs::write(
            &shim,
            "@ECHO off\r\n\"%dp0%\\node.exe\" \"%dp0%\\node_modules\\demo\\cli.js\" %*\r\n",
        )
        .expect("write shim");

        let unwrapped = unwrap_windows_cmd_shim(&shim);
        if which::which("node").is_ok() || Path::new(r"C:\Program Files\nodejs\node.exe").is_file() {
            let cmd = unwrapped.expect("should unwrap shim when node exists");
            assert_eq!(cmd.prefix_args.len(), 1);
            assert!(cmd.prefix_args[0].ends_with("cli.js"));
        }
    }
}
