use std::process::Stdio;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio_util::sync::CancellationToken;
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_tokio_command, JobProcessHandle};
use crate::types::VoiceDictationEvent;

#[derive(Clone)]
struct ActiveVoiceSession {
    token: CancellationToken,
    job: JobProcessHandle,
}

/*
    Manages native Windows speech-to-text dictation sessions using WinRT
    Windows.Media.SpeechRecognition.SpeechRecognizer with automatic offline
    fallback to System.Speech.Recognition.SpeechRecognitionEngine.
*/
#[derive(Clone, Default)]
pub struct VoiceDictationManager {
    active: Arc<Mutex<Option<ActiveVoiceSession>>>,
}

impl VoiceDictationManager {
    pub fn start(&self, app: AppHandle, language: Option<String>) -> AxonResult<()> {
        self.stop(None);

        if !cfg!(windows) {
            return Err(AxonError::ProcessFailed(
                "Native voice dictation is only available on Windows.".to_string(),
            ));
        }

        let token = CancellationToken::new();
        let job = JobProcessHandle::new_kill_on_close();
        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(ActiveVoiceSession {
                token: token.clone(),
                job: job.clone(),
            });
        }

        let clean_lang = language
            .as_deref()
            .map(str::trim)
            .filter(|s| {
                !s.is_empty()
                    && s.len() <= 20
                    && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
            })
            .unwrap_or("")
            .to_string();

        let script = build_windows_dictation_script(&clean_lang);
        let active_ref = self.active.clone();

        tokio::spawn(async move {
            let mut cmd = Command::new("powershell.exe");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &script,
            ]);
            cmd.stdin(Stdio::null());
            cmd.stdout(Stdio::piped());
            cmd.stderr(Stdio::piped());
            configure_tokio_command(&mut cmd);

            let Ok(mut child) = cmd.spawn() else {
                let _ = app.emit(
                    "voice://event",
                    VoiceDictationEvent {
                        status: "error".to_string(),
                        text: None,
                        detail: Some("Failed to start Windows speech recognition worker.".to_string()),
                    },
                );
                clear_session_if_matching(&active_ref, &token);
                return;
            };

            if let Some(pid) = child.id() {
                job.assign_pid(pid);
            }

            let Some(stdout) = child.stdout.take() else {
                job.terminate_tree();
                let _ = child.kill().await;
                clear_session_if_matching(&active_ref, &token);
                return;
            };

            let mut lines = BufReader::new(stdout).lines();
            let mut emitted_terminal = false;

            loop {
                let next_line = tokio::select! {
                    _ = token.cancelled() => {
                        job.terminate_tree();
                        let _ = child.kill().await;
                        break;
                    }
                    line = lines.next_line() => match line {
                        Ok(l) => l,
                        Err(_) => None,
                    },
                };

                let Some(raw) = next_line else {
                    break;
                };
                let trimmed = raw.trim();
                if trimmed.is_empty() {
                    continue;
                }
                if let Ok(ev) = serde_json::from_str::<VoiceDictationEvent>(trimmed) {
                    if matches!(ev.status.as_str(), "stopped" | "error") {
                        emitted_terminal = true;
                    }
                    let _ = app.emit("voice://event", &ev);
                }
            }

            let _ = child.wait().await;
            clear_session_if_matching(&active_ref, &token);
            if !emitted_terminal {
                let _ = app.emit(
                    "voice://event",
                    VoiceDictationEvent {
                        status: "stopped".to_string(),
                        text: None,
                        detail: None,
                    },
                );
            }
        });

        Ok(())
    }

    pub fn stop(&self, app: Option<&AppHandle>) -> bool {
        let prev = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(session) = prev {
            session.token.cancel();
            session.job.terminate_tree();
            if let Some(handle) = app {
                let _ = handle.emit(
                    "voice://event",
                    VoiceDictationEvent {
                        status: "stopped".to_string(),
                        text: None,
                        detail: None,
                    },
                );
            }
            return true;
        }
        false
    }
}

fn clear_session_if_matching(
    active: &Arc<Mutex<Option<ActiveVoiceSession>>>,
    token: &CancellationToken,
) {
    if let Ok(mut guard) = active.lock() {
        if let Some(ref cur) = *guard {
            if cur.token.is_cancelled() == token.is_cancelled() {
                let same_ptr = std::ptr::eq(
                    &cur.token as *const CancellationToken,
                    token as *const CancellationToken,
                );
                if same_ptr || cur.token.is_cancelled() {
                    *guard = None;
                }
            }
        }
    }
}

/*
    Build the hidden Windows PowerShell speech worker script. Tries WinRT
    SpeechRecognizer (modern Windows 10/11 neural dictation) first, and falls
    back seamlessly to offline System.Speech.Recognition.SpeechRecognitionEngine
    if Windows Online Speech recognition is turned off in Privacy settings.
*/
pub fn build_windows_dictation_script(language: &str) -> String {
    let lang_literal = language.replace('\'', "");
    format!(
        r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Emit-Voice([string]$status, [string]$text = $null, [string]$detail = $null) {{
  $obj = @{{ status = $status }}
  if ($null -ne $text) {{ $obj.text = $text }}
  if ($null -ne $detail) {{ $obj.detail = $detail }}
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}}

function Run-SystemSpeechFallback([string]$langTag) {{
  Add-Type -AssemblyName System.Speech
  $sre = $null
  try {{
    if (-not [string]::IsNullOrWhiteSpace($langTag)) {{
      try {{
        $ci = New-Object System.Globalization.CultureInfo($langTag)
        $sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine($ci)
      }} catch {{
        $sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine
      }}
    }} else {{
      $sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine
    }}
    $sre.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
    $sre.SetInputToDefaultAudioDevice()
    $hypSub = Register-ObjectEvent -InputObject $sre -EventName SpeechHypothesized -SourceIdentifier 'AxonVoiceHyp'
    $recSub = Register-ObjectEvent -InputObject $sre -EventName SpeechRecognized -SourceIdentifier 'AxonVoiceRec'
    $sre.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
    Emit-Voice 'listening' $null 'Offline Windows Speech engine active'
    $deadline = [DateTime]::UtcNow.AddSeconds(180)
    while ([DateTime]::UtcNow -lt $deadline) {{
      $ev = Wait-Event -Timeout 1
      if ($null -eq $ev) {{ continue }}
      try {{
        if ($ev.SourceIdentifier -eq 'AxonVoiceHyp') {{
          $t = $ev.SourceEventArgs.Result.Text
          if (-not [string]::IsNullOrWhiteSpace($t)) {{
            Emit-Voice 'interim' $t
          }}
        }} elseif ($ev.SourceIdentifier -eq 'AxonVoiceRec') {{
          $t = $ev.SourceEventArgs.Result.Text
          if (-not [string]::IsNullOrWhiteSpace($t)) {{
            Emit-Voice 'final' $t
            $deadline = [DateTime]::UtcNow.AddSeconds(180)
          }}
        }}
      }} finally {{
        Remove-Event -EventIdentifier $ev.EventIdentifier -ErrorAction SilentlyContinue
      }}
    }}
  }} catch {{
    $msg = $_.Exception.Message
    Emit-Voice 'error' $null "Voice input unavailable: $msg. Verify a microphone is connected and Windows Microphone access is enabled."
  }} finally {{
    Unregister-Event -SourceIdentifier 'AxonVoiceHyp' -ErrorAction SilentlyContinue
    Unregister-Event -SourceIdentifier 'AxonVoiceRec' -ErrorAction SilentlyContinue
    if ($null -ne $sre) {{
      try {{ $sre.RecognizeAsyncCancel() }} catch {{}}
      try {{ $sre.Dispose() }} catch {{}}
    }}
  }}
}}

$langTag = '{lang_literal}'
$usedWinRt = $false

try {{
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {{
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  }})[0]
  function Await-WinRt($op, $resultType) {{
    $asTask = $asTaskGeneric.MakeGenericMethod($resultType)
    $task = $asTask.Invoke($null, @($op))
    $task.Wait() | Out-Null
    return $task.Result
  }}

  $null = [Windows.Media.SpeechRecognition.SpeechRecognizer, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  $null = [Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  $null = [Windows.Media.SpeechRecognition.SpeechRecognitionResult, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  $null = [Windows.Media.SpeechRecognition.SpeechRecognitionTopicConstraint, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]
  $null = [Windows.Media.SpeechRecognition.SpeechRecognitionScenario, Windows.Media.SpeechRecognition, ContentType = WindowsRuntime]

  $rec = $null
  if (-not [string]::IsNullOrWhiteSpace($langTag)) {{
    try {{
      $null = [Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]
      $wlang = New-Object Windows.Globalization.Language($langTag)
      $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer($wlang)
    }} catch {{
      $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer
    }}
  }} else {{
    $rec = New-Object Windows.Media.SpeechRecognition.SpeechRecognizer
  }}

  $constraint = New-Object Windows.Media.SpeechRecognition.SpeechRecognitionTopicConstraint(
    [Windows.Media.SpeechRecognition.SpeechRecognitionScenario]::Dictation,
    'dictation'
  )
  $rec.Constraints.Add($constraint)
  $comp = Await-WinRt ($rec.CompileConstraintsAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionCompilationResult])
  if ($comp.Status.ToString() -ne 'Success') {{
    throw "WinRT speech compile failed: $($comp.Status)"
  }}
  $rec.Timeouts.InitialSilenceTimeout = [TimeSpan]::FromSeconds(12)
  $rec.Timeouts.EndSilenceTimeout = [TimeSpan]::FromSeconds(1.2)
  $rec.Timeouts.BabbleTimeout = [TimeSpan]::FromSeconds(20)

  $firstCheck = $true
  $deadline = [DateTime]::UtcNow.AddSeconds(180)
  while ([DateTime]::UtcNow -lt $deadline) {{
    if ($firstCheck) {{
      Emit-Voice 'listening' $null 'Windows Speech dictation active'
      $firstCheck = $false
    }}
    $res = Await-WinRt ($rec.RecognizeAsync()) ([Windows.Media.SpeechRecognition.SpeechRecognitionResult])
    $usedWinRt = $true
    if ($null -ne $res -and -not [string]::IsNullOrWhiteSpace($res.Text)) {{
      Emit-Voice 'final' $res.Text.Trim()
      $deadline = [DateTime]::UtcNow.AddSeconds(180)
    }}
  }}
  $rec.Dispose()
}} catch {{
  if (-not $usedWinRt) {{
    Run-SystemSpeechFallback $langTag
  }} else {{
    $msg = $_.Exception.Message
    Emit-Voice 'error' $null "Voice dictation stopped: $msg"
  }}
}}
Emit-Voice 'stopped'
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_windows_dictation_script_with_winrt_and_offline_fallback() {
        let script = build_windows_dictation_script("en-US");
        assert!(script.contains("Windows.Media.SpeechRecognition.SpeechRecognizer"));
        assert!(script.contains("System.Speech.Recognition.SpeechRecognitionEngine"));
        assert!(script.contains("$langTag = 'en-US'"));
    }
}
