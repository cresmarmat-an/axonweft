use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use base64::Engine as _;
use tauri::{AppHandle, Emitter};
use crate::error::{AxonError, AxonResult};
use crate::process::{configure_std_command, JobProcessHandle};
use crate::types::VoiceDictationEvent;

type VoiceEventSink = Arc<dyn Fn(VoiceDictationEvent) + Send + Sync + 'static>;

struct VoiceStopSignal {
    cancelled: AtomicBool,
    completed_status: Mutex<Option<i32>>,
    cv: Condvar,
}

impl VoiceStopSignal {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            completed_status: Mutex::new(None),
            cv: Condvar::new(),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
        if let Ok(_guard) = self.completed_status.lock() {
            self.cv.notify_all();
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }

    #[cfg(windows)]
    fn notify_completed(&self, status_code: i32) {
        if let Ok(mut guard) = self.completed_status.lock() {
            *guard = Some(status_code);
            self.cv.notify_all();
        }
    }
}

#[derive(Clone)]
struct ActiveVoiceSession {
    session_id: u64,
    signal: Arc<VoiceStopSignal>,
    job: JobProcessHandle,
}

/*
    Manages native Windows speech-to-text dictation sessions on a dedicated
    panic-safe OS worker thread (no Tokio runtime required). Uses Windows
    offline System.Speech.Recognition.SpeechRecognitionEngine (SAPI desktop
    recognizer) as the primary engine because unpackaged Win32 executables
    reliably capture live microphone audio, emit real-time AudioLevel meter
    telemetry (0..100), interim hypotheses, and final transcripts without
    Online Speech privacy consent blocks. Automatically falls back to WinRT
    SpeechRecognizer when no desktop SAPI recognizer pack is installed.
*/
#[derive(Clone)]
pub struct VoiceDictationManager {
    active: Arc<Mutex<Option<ActiveVoiceSession>>>,
    next_id: Arc<AtomicU64>,
}

impl Default for VoiceDictationManager {
    fn default() -> Self {
        Self {
            active: Arc::new(Mutex::new(None)),
            next_id: Arc::new(AtomicU64::new(1)),
        }
    }
}

impl VoiceDictationManager {
    pub fn start(&self, app: AppHandle, language: Option<String>) -> AxonResult<()> {
        let sink: VoiceEventSink = Arc::new(move |ev| {
            let _ = app.emit("voice://event", &ev);
        });
        self.start_with_sink(language, sink)
    }

    pub fn stop(&self, app: Option<&AppHandle>) -> bool {
        let stopped = self.stop_internal();
        if stopped {
            if let Some(handle) = app {
                let _ = handle.emit(
                    "voice://event",
                    VoiceDictationEvent {
                        status: "stopped".to_string(),
                        text: None,
                        detail: None,
                        level: None,
                    },
                );
            }
        }
        stopped
    }

    fn stop_internal(&self) -> bool {
        let prev = self.active.lock().ok().and_then(|mut g| g.take());
        if let Some(session) = prev {
            session.signal.cancel();
            session.job.terminate_tree();
            return true;
        }
        false
    }

    fn start_with_sink(&self, language: Option<String>, emit: VoiceEventSink) -> AxonResult<()> {
        self.stop_internal();

        if !cfg!(windows) {
            return Err(AxonError::ProcessFailed(
                "Native voice dictation is only available on Windows.".to_string(),
            ));
        }

        let session_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let signal = Arc::new(VoiceStopSignal::new());
        let job = JobProcessHandle::new_kill_on_close();
        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(ActiveVoiceSession {
                session_id,
                signal: signal.clone(),
                job: job.clone(),
            });
        }

        let clean_lang = sanitize_language_tag(language.as_deref());
        let active_ref = self.active.clone();

        std::thread::Builder::new()
            .name(format!("axonweft-voice-{session_id}"))
            .spawn(move || {
                let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    #[cfg(windows)]
                    run_windows_voice_worker(&clean_lang, &signal, &job, &emit);
                }));
                if outcome.is_err() && !signal.is_cancelled() {
                    emit(VoiceDictationEvent {
                        status: "error".to_string(),
                        text: None,
                        detail: Some(
                            "Voice recognition worker encountered an unexpected error.".to_string(),
                        ),
                        level: None,
                    });
                }
                clear_session_if_matching(&active_ref, session_id);
            })
            .map_err(|err| {
                clear_session_if_matching(&self.active, session_id);
                AxonError::ProcessFailed(format!("Failed to launch voice worker thread: {err}"))
            })?;

        Ok(())
    }
}

fn sanitize_language_tag(language: Option<&str>) -> String {
    language
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 20
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        .unwrap_or("")
        .to_string()
}

fn clear_session_if_matching(active: &Arc<Mutex<Option<ActiveVoiceSession>>>, session_id: u64) {
    if let Ok(mut guard) = active.lock() {
        if guard.as_ref().is_some_and(|s| s.session_id == session_id) {
            *guard = None;
        }
    }
}

#[cfg(windows)]
enum SystemSpeechOutcome {
    StoppedCleanly,
    FallbackWinRt,
    FatalError(String),
}

#[cfg(windows)]
enum WinRtOutcome {
    StoppedCleanly,
    FatalMicError(String),
}

#[cfg(windows)]
fn run_windows_voice_worker(
    clean_lang: &str,
    signal: &Arc<VoiceStopSignal>,
    job: &JobProcessHandle,
    emit: &VoiceEventSink,
) {
    match run_system_speech_primary(clean_lang, signal, job, emit) {
        SystemSpeechOutcome::StoppedCleanly => {
            if !signal.is_cancelled() {
                emit(VoiceDictationEvent {
                    status: "stopped".to_string(),
                    text: None,
                    detail: None,
                    level: None,
                });
            }
        }
        SystemSpeechOutcome::FatalError(msg) => {
            if !signal.is_cancelled() {
                emit(VoiceDictationEvent {
                    status: "error".to_string(),
                    text: None,
                    detail: Some(msg),
                    level: None,
                });
            }
        }
        SystemSpeechOutcome::FallbackWinRt => {
            if !signal.is_cancelled() {
                match run_winrt_continuous_dictation(clean_lang, signal, emit) {
                    WinRtOutcome::StoppedCleanly => {
                        if !signal.is_cancelled() {
                            emit(VoiceDictationEvent {
                                status: "stopped".to_string(),
                                text: None,
                                detail: None,
                                level: None,
                            });
                        }
                    }
                    WinRtOutcome::FatalMicError(msg) => {
                        if !signal.is_cancelled() {
                            emit(VoiceDictationEvent {
                                status: "error".to_string(),
                                text: None,
                                detail: Some(msg),
                                level: None,
                            });
                        }
                    }
                }
            }
        }
    }
}

#[cfg(windows)]
fn run_system_speech_primary(
    clean_lang: &str,
    signal: &Arc<VoiceStopSignal>,
    job: &JobProcessHandle,
    emit: &VoiceEventSink,
) -> SystemSpeechOutcome {
    let script = build_offline_speech_script(clean_lang);
    let encoded = encode_powershell_utf16le_base64(&script);

    let mut cmd = Command::new("powershell.exe");
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        &encoded,
    ]);
    cmd.stdin(Stdio::null());
    cmd.stdout(Stdio::piped());
    cmd.stderr(Stdio::null());
    configure_std_command(&mut cmd);

    let Ok(mut child) = cmd.spawn() else {
        return SystemSpeechOutcome::FallbackWinRt;
    };

    job.assign_pid(child.id());

    let mut fallback_requested = false;
    let mut fatal_error: Option<String> = None;
    let mut emitted_listening = false;

    if let Some(stdout) = child.stdout.take() {
        let reader = BufReader::new(stdout);
        for line in reader.lines() {
            if signal.is_cancelled() {
                break;
            }
            let Ok(raw) = line else {
                break;
            };
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Ok(ev) = serde_json::from_str::<VoiceDictationEvent>(trimmed) {
                match ev.status.as_str() {
                    "fallback_winrt" => {
                        fallback_requested = true;
                        break;
                    }
                    "listening" => {
                        emitted_listening = true;
                        if !signal.is_cancelled() {
                            emit(ev);
                        }
                    }
                    "error" => {
                        fatal_error = ev.detail.clone();
                        break;
                    }
                    "stopped" => {
                        break;
                    }
                    _ => {
                        if !signal.is_cancelled() {
                            emit(ev);
                        }
                    }
                }
            }
        }
    }

    job.terminate_tree();
    let _ = child.kill();
    let _ = child.wait();

    if signal.is_cancelled() {
        return SystemSpeechOutcome::StoppedCleanly;
    }
    if fallback_requested {
        return SystemSpeechOutcome::FallbackWinRt;
    }
    if let Some(err) = fatal_error {
        return SystemSpeechOutcome::FatalError(err);
    }
    if !emitted_listening {
        return SystemSpeechOutcome::FallbackWinRt;
    }
    SystemSpeechOutcome::StoppedCleanly
}

#[cfg(windows)]
fn run_winrt_continuous_dictation(
    clean_lang: &str,
    signal: &Arc<VoiceStopSignal>,
    emit: &VoiceEventSink,
) -> WinRtOutcome {
    use windows::core::HSTRING;
    use windows::Foundation::{TimeSpan, TypedEventHandler};
    use windows::Globalization::Language;
    use windows::Media::SpeechRecognition::{
        SpeechContinuousRecognitionCompletedEventArgs,
        SpeechContinuousRecognitionResultGeneratedEventArgs, SpeechContinuousRecognitionSession,
        SpeechRecognitionHypothesisGeneratedEventArgs, SpeechRecognitionResultStatus,
        SpeechRecognitionScenario, SpeechRecognitionTopicConstraint, SpeechRecognizer,
    };

    let rec = if !clean_lang.is_empty() {
        let tag = HSTRING::from(clean_lang);
        Language::CreateLanguage(&tag)
            .and_then(|lang| SpeechRecognizer::Create(&lang))
            .or_else(|_| SpeechRecognizer::new())
    } else {
        SpeechRecognizer::new()
    };

    let Ok(rec) = rec else {
        return WinRtOutcome::FatalMicError(
            "Windows Speech Recognizer is unavailable. Install an English speech pack in Windows Settings > Time & Language > Speech.".to_string(),
        );
    };

    if let Ok(constraints) = rec.Constraints() {
        let topic = SpeechRecognitionTopicConstraint::Create(
            SpeechRecognitionScenario::Dictation,
            &HSTRING::from("dictation"),
        );
        if let Ok(tc) = topic {
            let _ = constraints.Append(&tc);
        }
    }

    let compile_ok = rec
        .CompileConstraintsAsync()
        .and_then(|op| op.join())
        .and_then(|res| res.Status())
        .is_ok_and(|st| st == SpeechRecognitionResultStatus::Success);
    if !compile_ok {
        let _ = rec.Close();
        return WinRtOutcome::FatalMicError(
            "Failed to compile Windows Speech dictation grammar. Verify a Speech language pack is installed.".to_string(),
        );
    }

    let Ok(cont) = rec.ContinuousRecognitionSession() else {
        let _ = rec.Close();
        return WinRtOutcome::FatalMicError(
            "Windows Continuous Speech Recognition session could not be created.".to_string(),
        );
    };

    let _ = cont.SetAutoStopSilenceTimeout(TimeSpan {
        Duration: 180 * 10_000_000,
    });

    let hyp_signal = signal.clone();
    let hyp_emit = emit.clone();
    let hyp_token = rec.HypothesisGenerated(&TypedEventHandler::<
        SpeechRecognizer,
        SpeechRecognitionHypothesisGeneratedEventArgs,
    >::new(move |_sender, args| {
        if hyp_signal.is_cancelled() {
            return Ok(());
        }
        if let Some(ev_args) = args.as_ref() {
            if let Ok(hyp) = ev_args.Hypothesis() {
                if let Ok(raw) = hyp.Text() {
                    let text = raw.to_string_lossy();
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        hyp_emit(VoiceDictationEvent {
                            status: "interim".to_string(),
                            text: Some(trimmed.to_string()),
                            detail: None,
                            level: None,
                        });
                    }
                }
            }
        }
        Ok(())
    }));

    let res_signal = signal.clone();
    let res_emit = emit.clone();
    let res_token = cont.ResultGenerated(&TypedEventHandler::<
        SpeechContinuousRecognitionSession,
        SpeechContinuousRecognitionResultGeneratedEventArgs,
    >::new(move |_sender, args| {
        if res_signal.is_cancelled() {
            return Ok(());
        }
        if let Some(ev_args) = args.as_ref() {
            if let Ok(result) = ev_args.Result() {
                if let Ok(raw) = result.Text() {
                    let text = raw.to_string_lossy();
                    let trimmed = text.trim();
                    if !trimmed.is_empty() {
                        res_emit(VoiceDictationEvent {
                            status: "final".to_string(),
                            text: Some(trimmed.to_string()),
                            detail: None,
                            level: None,
                        });
                    }
                }
            }
        }
        Ok(())
    }));

    let comp_signal = signal.clone();
    let comp_token = cont.Completed(&TypedEventHandler::<
        SpeechContinuousRecognitionSession,
        SpeechContinuousRecognitionCompletedEventArgs,
    >::new(move |_sender, args| {
        let code = args
            .as_ref()
            .and_then(|a| a.Status().ok())
            .map(|s| s.0)
            .unwrap_or(SpeechRecognitionResultStatus::Unknown.0);
        comp_signal.notify_completed(code);
        Ok(())
    }));

    if signal.is_cancelled() {
        cleanup_winrt(&rec, &cont, hyp_token.ok(), res_token.ok(), comp_token.ok());
        return WinRtOutcome::StoppedCleanly;
    }

    let start_res = cont.StartAsync().and_then(|op| op.join());
    if let Err(err) = start_res {
        let hr = err.code().0 as u32;
        cleanup_winrt(&rec, &cont, hyp_token.ok(), res_token.ok(), comp_token.ok());
        if hr == 0x8007_0490 {
            return WinRtOutcome::FatalMicError(
                "No active microphone detected. Connect a microphone and verify Windows Microphone access is enabled.".to_string(),
            );
        }
        return WinRtOutcome::FatalMicError(format!(
            "Windows Speech dictation could not start (0x{hr:08X}). Check Windows Microphone and Speech settings."
        ));
    }

    if !signal.is_cancelled() {
        emit(VoiceDictationEvent {
            status: "listening".to_string(),
            text: None,
            detail: Some("Windows Speech dictation active".to_string()),
            level: Some(0),
        });
    }

    let deadline = Instant::now() + Duration::from_secs(185);
    let mut completion_code: Option<i32> = None;

    if let Ok(mut guard) = signal.completed_status.lock() {
        loop {
            if let Some(code) = *guard {
                completion_code = Some(code);
                break;
            }
            if signal.is_cancelled() || Instant::now() >= deadline {
                break;
            }
            match signal.cv.wait_timeout(guard, Duration::from_millis(250)) {
                Ok((next_guard, _)) => guard = next_guard,
                Err(poisoned) => {
                    completion_code = *poisoned.into_inner().0;
                    break;
                }
            }
        }
    }

    let _ = cont.CancelAsync().and_then(|op| op.join());
    cleanup_winrt(&rec, &cont, hyp_token.ok(), res_token.ok(), comp_token.ok());

    if signal.is_cancelled() {
        return WinRtOutcome::StoppedCleanly;
    }

    if let Some(code) = completion_code {
        let st = SpeechRecognitionResultStatus(code);
        if st == SpeechRecognitionResultStatus::MicrophoneUnavailable {
            return WinRtOutcome::FatalMicError(
                "Microphone unavailable. Connect a microphone and enable Windows Microphone privacy access.".to_string(),
            );
        }
        if st == SpeechRecognitionResultStatus::AudioQualityFailure {
            return WinRtOutcome::FatalMicError(
                "Audio signal error while listening. Verify your default Windows recording device.".to_string(),
            );
        }
    }

    WinRtOutcome::StoppedCleanly
}

#[cfg(windows)]
fn cleanup_winrt(
    rec: &windows::Media::SpeechRecognition::SpeechRecognizer,
    cont: &windows::Media::SpeechRecognition::SpeechContinuousRecognitionSession,
    hyp_token: Option<i64>,
    res_token: Option<i64>,
    comp_token: Option<i64>,
) {
    if let Some(tok) = res_token {
        let _ = cont.RemoveResultGenerated(tok);
    }
    if let Some(tok) = comp_token {
        let _ = cont.RemoveCompleted(tok);
    }
    if let Some(tok) = hyp_token {
        let _ = rec.RemoveHypothesisGenerated(tok);
    }
    let _ = rec.Close();
}

/*
    Encode a PowerShell script to UTF-16LE Base64 for `-EncodedCommand`,
    preventing Win32 CommandLineToArgvW quote stripping.
*/
pub fn encode_powershell_utf16le_base64(script: &str) -> String {
    let mut bytes = Vec::with_capacity(script.len() * 2);
    for unit in script.encode_utf16() {
        bytes.extend_from_slice(&unit.to_le_bytes());
    }
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

/*
    Primary Windows SAPI desktop speech-to-text worker (System.Speech).
    Captures live audio from the default Windows recording device, streams
    throttled microphone audio levels (0..100), live interim hypotheses,
    and finalized recognized phrases with zero Online Speech consent issues.
*/
pub fn build_offline_speech_script(language: &str) -> String {
    let lang_literal = language.replace('\'', "");
    format!(
        r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Emit-Voice([string]$status, [string]$text = $null, [string]$detail = $null, $level = $null) {{
  $obj = @{{ status = $status }}
  if ($null -ne $text) {{ $obj.text = $text }}
  if ($null -ne $detail) {{ $obj.detail = $detail }}
  if ($null -ne $level) {{ $obj.level = [int]$level }}
  [Console]::Out.WriteLine(($obj | ConvertTo-Json -Compress))
  [Console]::Out.Flush()
}}

$langTag = '{lang_literal}'
Add-Type -AssemblyName System.Speech
$sre = $null
try {{
  $installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
  if ($installed.Count -eq 0) {{
    Emit-Voice 'fallback_winrt' $null 'No desktop SAPI recognizer installed'
    exit 0
  }}

  $chosenInfo = $null
  if (-not [string]::IsNullOrWhiteSpace($langTag)) {{
    $chosenInfo = $installed | Where-Object {{ $_.Culture.Name -ieq $langTag }} | Select-Object -First 1
    if ($null -eq $chosenInfo -and $langTag.Contains('-')) {{
      $prefix = $langTag.Split('-')[0]
      $chosenInfo = $installed | Where-Object {{ $_.Culture.TwoLetterISOLanguageName -ieq $prefix }} | Select-Object -First 1
    }}
  }}
  if ($null -eq $chosenInfo) {{
    $chosenInfo = $installed | Where-Object {{ $_.Culture.Name -ieq 'en-US' }} | Select-Object -First 1
  }}
  if ($null -eq $chosenInfo) {{
    $chosenInfo = $installed[0]
  }}

  $sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosenInfo)
  $sre.InitialSilenceTimeout = [TimeSpan]::Zero
  $sre.BabbleTimeout = [TimeSpan]::Zero
  $sre.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(450)
  $sre.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(700)
  try {{ $sre.UpdateRecognizerSetting('CFGConfidenceRejectionThreshold', 15) }} catch {{}}
  try {{ $sre.UpdateRecognizerSetting('AdaptationOn', 1) }} catch {{}}

  $grammar = New-Object System.Speech.Recognition.DictationGrammar
  $grammar.Name = 'AxonweftDictation'
  $sre.LoadGrammar($grammar)
  $sre.SetInputToDefaultAudioDevice()

  $null = Register-ObjectEvent -InputObject $sre -EventName SpeechHypothesized -SourceIdentifier 'AxonVoiceHyp'
  $null = Register-ObjectEvent -InputObject $sre -EventName SpeechRecognized -SourceIdentifier 'AxonVoiceRec'
  $null = Register-ObjectEvent -InputObject $sre -EventName SpeechRecognitionRejected -SourceIdentifier 'AxonVoiceRej'
  $null = Register-ObjectEvent -InputObject $sre -EventName RecognizeCompleted -SourceIdentifier 'AxonVoiceDone'

  $sre.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)
  $engineDesc = "Live mic active ($($chosenInfo.Culture.Name))"
  Emit-Voice 'listening' $null $engineDesc 0

  $deadline = [DateTime]::UtcNow.AddSeconds(240)
  $lastLevel = -1
  $lastLevelAt = [DateTime]::UtcNow
  $lastHyp = ''
  $completed = $false

  while (-not $completed -and [DateTime]::UtcNow -lt $deadline) {{
    $drained = $false
    while ($true) {{
      $ev = Get-Event -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($null -eq $ev) {{ break }}
      $drained = $true
      try {{
        if ($ev.SourceIdentifier -eq 'AxonVoiceHyp') {{
          $t = $ev.SourceEventArgs.Result.Text
          if (-not [string]::IsNullOrWhiteSpace($t)) {{
            $lastHyp = $t.Trim()
            Emit-Voice 'interim' $lastHyp $null $sre.AudioLevel
          }}
        }} elseif ($ev.SourceIdentifier -eq 'AxonVoiceRec') {{
          $t = $ev.SourceEventArgs.Result.Text
          $lastHyp = ''
          if (-not [string]::IsNullOrWhiteSpace($t)) {{
            Emit-Voice 'final' $t.Trim() $null $sre.AudioLevel
            $deadline = [DateTime]::UtcNow.AddSeconds(240)
          }}
        }} elseif ($ev.SourceIdentifier -eq 'AxonVoiceRej') {{
          $res = $ev.SourceEventArgs.Result
          $emitted = $false
          if ($null -ne $res -and $res.Alternates.Count -gt 0) {{
            $alt = $res.Alternates[0]
            if ($alt.Confidence -ge 0.16 -and -not [string]::IsNullOrWhiteSpace($alt.Text)) {{
              Emit-Voice 'final' $alt.Text.Trim() $null $sre.AudioLevel
              $deadline = [DateTime]::UtcNow.AddSeconds(240)
              $emitted = $true
            }}
          }}
          if (-not $emitted -and -not [string]::IsNullOrWhiteSpace($lastHyp)) {{
            Emit-Voice 'final' $lastHyp $null $sre.AudioLevel
            $deadline = [DateTime]::UtcNow.AddSeconds(240)
          }}
          $lastHyp = ''
        }} elseif ($ev.SourceIdentifier -eq 'AxonVoiceDone') {{
          $doneErr = $ev.SourceEventArgs.Error
          if ($null -ne $doneErr) {{
            Emit-Voice 'error' $null "Microphone capture stopped: $($doneErr.Message)"
          }}
          $completed = $true
        }}
      }} finally {{
        Remove-Event -EventIdentifier $ev.EventIdentifier -ErrorAction SilentlyContinue
      }}
    }}

    $now = [DateTime]::UtcNow
    $lvl = [int]$sre.AudioLevel
    if ($lvl -ne $lastLevel -or ($now - $lastLevelAt).TotalMilliseconds -ge 220) {{
      $lastLevel = $lvl
      $lastLevelAt = $now
      Emit-Voice 'level' $null $null $lvl
    }}

    if (-not $drained) {{
      Start-Sleep -Milliseconds 95
    }}
  }}
}} catch {{
  $msg = $_.Exception.Message
  Emit-Voice 'error' $null "Voice input unavailable: $msg. Verify a microphone is connected and Windows Microphone access is enabled."
}} finally {{
  Unregister-Event -SourceIdentifier 'AxonVoiceHyp' -ErrorAction SilentlyContinue
  Unregister-Event -SourceIdentifier 'AxonVoiceRec' -ErrorAction SilentlyContinue
  Unregister-Event -SourceIdentifier 'AxonVoiceRej' -ErrorAction SilentlyContinue
  Unregister-Event -SourceIdentifier 'AxonVoiceDone' -ErrorAction SilentlyContinue
  if ($null -ne $sre) {{
    try {{ $sre.RecognizeAsyncCancel() }} catch {{}}
    try {{ $sre.Dispose() }} catch {{}}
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
    fn encodes_utf16le_powershell_script_with_level_telemetry() {
        let script = build_offline_speech_script("en-US");
        assert!(script.contains("System.Speech.Recognition.SpeechRecognitionEngine"));
        assert!(script.contains("InstalledRecognizers"));
        assert!(script.contains("AudioLevel"));
        assert!(script.contains("$langTag = 'en-US'"));

        let encoded = encode_powershell_utf16le_base64(&script);
        let raw = base64::engine::general_purpose::STANDARD
            .decode(&encoded)
            .expect("valid base64");
        assert_eq!(raw.len() % 2, 0);
        let units: Vec<u16> = raw
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        let decoded = String::from_utf16(&units).expect("valid utf-16le");
        assert_eq!(decoded, script);
    }

    #[test]
    fn starts_emits_listening_and_stops_cleanly_without_tokio_runtime() {
        let handle = std::thread::spawn(|| {
            let mgr = VoiceDictationManager::default();
            let events = Arc::new(Mutex::new(Vec::<VoiceDictationEvent>::new()));
            let events_sink = events.clone();
            let sink: VoiceEventSink = Arc::new(move |ev| {
                if let Ok(mut guard) = events_sink.lock() {
                    guard.push(ev);
                }
            });
            mgr.start_with_sink(Some("en-US".to_string()), sink)
                .expect("start voice without tokio runtime");
            let wait_until = Instant::now() + Duration::from_secs(12);
            while Instant::now() < wait_until {
                let got_signal = events
                    .lock()
                    .ok()
                    .is_some_and(|list| {
                        list.iter()
                            .any(|e| e.status == "listening" || e.status == "error")
                    });
                if got_signal {
                    break;
                }
                std::thread::sleep(Duration::from_millis(80));
            }
            let captured = events.lock().expect("lock").clone();
            assert!(
                captured.iter().any(|e| e.status == "listening" || e.status == "error"),
                "expected voice worker to report listening or explicit error, got: {captured:?}"
            );
            let still_listening = captured.iter().any(|e| e.status == "listening")
                && !captured.iter().any(|e| e.status == "error" || e.status == "stopped");
            if still_listening {
                assert!(mgr.stop_internal());
            } else {
                let _ = mgr.stop_internal();
            }
            assert!(!mgr.stop_internal());
        });
        handle.join().expect("voice lifecycle thread must not panic");
    }
}
