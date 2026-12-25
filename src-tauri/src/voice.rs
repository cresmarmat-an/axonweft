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
    panic-safe OS worker thread (no Tokio runtime required). Uses in-process
    WinRT Windows.Media.SpeechRecognition.SpeechRecognizer with continuous
    recognition and real-time HypothesisGenerated interim streaming, falling
    back cleanly to offline System.Speech via UTF-16LE -EncodedCommand when
    Windows Online Speech privacy consent is disabled or offline.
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
enum WinRtOutcome {
    StoppedCleanly,
    FallbackOffline,
    FatalMicError(String),
}

#[cfg(windows)]
fn run_windows_voice_worker(
    clean_lang: &str,
    signal: &Arc<VoiceStopSignal>,
    job: &JobProcessHandle,
    emit: &VoiceEventSink,
) {
    match run_winrt_continuous_dictation(clean_lang, signal, emit) {
        WinRtOutcome::StoppedCleanly => {
            if !signal.is_cancelled() {
                emit(VoiceDictationEvent {
                    status: "stopped".to_string(),
                    text: None,
                    detail: None,
                });
            }
        }
        WinRtOutcome::FatalMicError(msg) => {
            if !signal.is_cancelled() {
                emit(VoiceDictationEvent {
                    status: "error".to_string(),
                    text: None,
                    detail: Some(msg),
                });
            }
        }
        WinRtOutcome::FallbackOffline => {
            if !signal.is_cancelled() {
                run_offline_system_speech_fallback(clean_lang, signal, job, emit);
            }
        }
    }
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
        SpeechRecognizer,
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
        return WinRtOutcome::FallbackOffline;
    };

    let compile_ok = rec
        .CompileConstraintsAsync()
        .and_then(|op| op.join())
        .and_then(|res| res.Status())
        .is_ok_and(|st| st == SpeechRecognitionResultStatus::Success);
    if !compile_ok {
        let _ = rec.Close();
        return WinRtOutcome::FallbackOffline;
    }

    let Ok(cont) = rec.ContinuousRecognitionSession() else {
        let _ = rec.Close();
        return WinRtOutcome::FallbackOffline;
    };

    let _ = cont.SetAutoStopSilenceTimeout(TimeSpan {
        Duration: 180 * 10_000_000,
    });

    let recognized_any = Arc::new(AtomicBool::new(false));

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
                        });
                    }
                }
            }
        }
        Ok(())
    }));

    let res_signal = signal.clone();
    let res_emit = emit.clone();
    let res_flag = recognized_any.clone();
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
                        res_flag.store(true, Ordering::Relaxed);
                        res_emit(VoiceDictationEvent {
                            status: "final".to_string(),
                            text: Some(trimmed.to_string()),
                            detail: None,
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
        /*
            0x80045509 (SPERR_SPEECH_PRIVACY_POLICY_NOT_ACCEPTED) and network
            or topic errors fall back cleanly to offline System.Speech.
            0x80045501 / 0x80070490 (audio device unavailable) reports directly.
        */
        if hr == 0x8007_0490 {
            return WinRtOutcome::FatalMicError(
                "No active microphone detected. Connect a microphone and verify Windows Microphone access is enabled.".to_string(),
            );
        }
        return WinRtOutcome::FallbackOffline;
    }

    if !signal.is_cancelled() {
        emit(VoiceDictationEvent {
            status: "listening".to_string(),
            text: None,
            detail: Some("Windows Speech dictation active".to_string()),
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
        if !recognized_any.load(Ordering::Relaxed)
            && (st == SpeechRecognitionResultStatus::NetworkFailure
                || st == SpeechRecognitionResultStatus::TopicLanguageNotSupported
                || st == SpeechRecognitionResultStatus::GrammarCompilationFailure)
        {
            return WinRtOutcome::FallbackOffline;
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

#[cfg(windows)]
fn run_offline_system_speech_fallback(
    clean_lang: &str,
    signal: &Arc<VoiceStopSignal>,
    job: &JobProcessHandle,
    emit: &VoiceEventSink,
) {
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
        if !signal.is_cancelled() {
            emit(VoiceDictationEvent {
                status: "error".to_string(),
                text: None,
                detail: Some("Failed to launch offline Windows Speech engine.".to_string()),
            });
        }
        return;
    };

    job.assign_pid(child.id());

    let mut emitted_terminal = false;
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
                if matches!(ev.status.as_str(), "stopped" | "error") {
                    emitted_terminal = true;
                }
                if !signal.is_cancelled() {
                    emit(ev);
                }
            }
        }
    }

    job.terminate_tree();
    let _ = child.kill();
    let _ = child.wait();

    if !emitted_terminal && !signal.is_cancelled() {
        emit(VoiceDictationEvent {
            status: "stopped".to_string(),
            text: None,
            detail: None,
        });
    }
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
    Offline System.Speech PowerShell worker used automatically when WinRT
    Online Speech privacy consent is disabled or network is unavailable.
*/
pub fn build_offline_speech_script(language: &str) -> String {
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

$langTag = '{lang_literal}'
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
  $null = Register-ObjectEvent -InputObject $sre -EventName SpeechHypothesized -SourceIdentifier 'AxonVoiceHyp'
  $null = Register-ObjectEvent -InputObject $sre -EventName SpeechRecognized -SourceIdentifier 'AxonVoiceRec'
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
Emit-Voice 'stopped'
"#
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_utf16le_powershell_fallback_script_cleanly() {
        let script = build_offline_speech_script("en-US");
        assert!(script.contains("System.Speech.Recognition.SpeechRecognitionEngine"));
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
    fn starts_and_stops_from_plain_non_tokio_thread_without_panic() {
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
            std::thread::sleep(Duration::from_millis(200));
            assert!(mgr.stop_internal());
            assert!(!mgr.stop_internal());
        });
        handle.join().expect("voice lifecycle thread must not panic");
    }
}
