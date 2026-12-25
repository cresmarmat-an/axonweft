use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use base64::Engine as _;
use tauri::{AppHandle, Emitter};
use crate::error::{AxonError, AxonResult};
use crate::process::configure_std_command;
use crate::types::{VoiceDictationEvent, VoiceRecordingResult};

pub const VOICE_SAMPLE_RATE: u32 = 16_000;
const CHUNK_SAMPLES: usize = 640; /* 40ms at 16 kHz -> smooth 25 fps loudness updates */
const RING_BUFFERS: usize = 8; /* 320ms jitter buffer */
const MAX_RECORD_SECONDS: usize = 300; /* 5 minute safety cap */
const MAX_RECORD_SAMPLES: usize = (VOICE_SAMPLE_RATE as usize) * MAX_RECORD_SECONDS;

type VoiceEventSink = Arc<dyn Fn(VoiceDictationEvent) + Send + Sync + 'static>;

struct ActiveRecordingSession {
    session_id: u64,
    stop_flag: Arc<AtomicBool>,
    result_rx: Mutex<Option<mpsc::Receiver<Option<VoiceRecordingResult>>>>,
}

/*
    Native Windows 16 kHz mono 16-bit PCM audio recorder powered directly by
    Win32 `winmm.dll` (`waveInOpen` / `waveInAddBuffer` / `waveInStart`).
    Starts in <10ms with zero shell overhead, streams 25 fps perceptual RMS
    loudness telemetry (0..100) to animate the reactive voice waves around the
    mic button, and flushes all buffered samples on stop into a clean PCM/WAV
    payload ready for local neural Whisper speech-to-text transcription.
*/
#[derive(Clone)]
pub struct VoiceDictationManager {
    active: Arc<Mutex<Option<Arc<ActiveRecordingSession>>>>,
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
    pub fn start(&self, app: AppHandle, _language: Option<String>) -> AxonResult<()> {
        let sink: VoiceEventSink = Arc::new(move |ev| {
            let _ = app.emit("voice://event", &ev);
        });
        self.start_with_sink(sink)
    }

    pub fn stop(&self, app: Option<&AppHandle>) -> bool {
        self.stop_and_collect(app).is_some()
    }

    pub fn stop_and_collect(&self, app: Option<&AppHandle>) -> Option<VoiceRecordingResult> {
        let prev = self.active.lock().ok().and_then(|mut g| g.take());
        let session = prev?;
        session.stop_flag.store(true, Ordering::Release);

        let rx = session.result_rx.lock().ok().and_then(|mut g| g.take());
        let recorded = rx.and_then(|receiver| {
            receiver
                .recv_timeout(Duration::from_millis(2500))
                .ok()
                .flatten()
        });

        if let Some(handle) = app {
            let _ = handle.emit(
                "voice://event",
                VoiceDictationEvent {
                    status: "stopped".to_string(),
                    text: None,
                    detail: None,
                    level: Some(0),
                },
            );
        }

        recorded
    }

    fn start_with_sink(&self, emit: VoiceEventSink) -> AxonResult<()> {
        let _ = self.stop_and_collect(None);

        if !cfg!(windows) {
            return Err(AxonError::ProcessFailed(
                "Native microphone capture is only available on Windows.".to_string(),
            ));
        }

        let session_id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let stop_flag = Arc::new(AtomicBool::new(false));
        let (result_tx, result_rx) = mpsc::channel::<Option<VoiceRecordingResult>>();

        let session = Arc::new(ActiveRecordingSession {
            session_id,
            stop_flag: stop_flag.clone(),
            result_rx: Mutex::new(Some(result_rx)),
        });

        if let Ok(mut guard) = self.active.lock() {
            *guard = Some(session);
        }

        let active_ref = self.active.clone();

        std::thread::Builder::new()
            .name(format!("axonweft-voice-rec-{session_id}"))
            .spawn(move || {
                let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    #[cfg(windows)]
                    {
                        record_windows_wave_in(&stop_flag, &emit)
                    }
                    #[cfg(not(windows))]
                    {
                        None
                    }
                }));

                match outcome {
                    Ok(recording) => {
                        let _ = result_tx.send(recording);
                    }
                    Err(_) => {
                        if !stop_flag.load(Ordering::Acquire) {
                            emit(VoiceDictationEvent {
                                status: "error".to_string(),
                                text: None,
                                detail: Some(
                                    "Audio recorder encountered an unexpected error.".to_string(),
                                ),
                                level: Some(0),
                            });
                        }
                        let _ = result_tx.send(None);
                    }
                }

                clear_session_if_matching(&active_ref, session_id);
            })
            .map_err(|err| {
                clear_session_if_matching(&self.active, session_id);
                AxonError::ProcessFailed(format!("Failed to launch audio recorder thread: {err}"))
            })?;

        Ok(())
    }
}

fn clear_session_if_matching(
    active: &Arc<Mutex<Option<Arc<ActiveRecordingSession>>>>,
    session_id: u64,
) {
    if let Ok(mut guard) = active.lock() {
        if guard.as_ref().is_some_and(|s| s.session_id == session_id) {
            *guard = None;
        }
    }
}

/*
    Compute a responsive perceptual loudness level (0..100) from 16-bit mono PCM
    samples using RMS energy with a light noise floor gate and gamma curve so
    ambient silence stays near 0 while normal speech animates cleanly from
    25..85 and louder speech swells to 90..100.
*/
pub fn compute_pcm_rms_level(samples: &[i16]) -> u8 {
    if samples.is_empty() {
        return 0;
    }
    let mut sum_sq: f64 = 0.0;
    for &s in samples {
        let norm = (s as f64) / 32768.0;
        sum_sq += norm * norm;
    }
    let rms = (sum_sq / (samples.len() as f64)).sqrt();
    if rms < 0.0035 {
        return 0;
    }
    let scaled = ((rms / 0.16).powf(0.58) * 100.0).clamp(0.0, 100.0);
    scaled.round() as u8
}

/*
    Encode 16-bit signed little-endian mono PCM samples into a standard 44-byte
    RIFF/WAVE container.
*/
pub fn encode_pcm16_wav(samples: &[i16], sample_rate: u32) -> Vec<u8> {
    let data_bytes = (samples.len() * 2) as u32;
    let riff_size = 36u32.saturating_add(data_bytes);
    let byte_rate = sample_rate * 2;
    let block_align: u16 = 2;
    let bits_per_sample: u16 = 16;

    let mut out = Vec::with_capacity(44 + samples.len() * 2);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&riff_size.to_le_bytes());
    out.extend_from_slice(b"WAVE");
    out.extend_from_slice(b"fmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); /* PCM */
    out.extend_from_slice(&1u16.to_le_bytes()); /* Mono */
    out.extend_from_slice(&sample_rate.to_le_bytes());
    out.extend_from_slice(&byte_rate.to_le_bytes());
    out.extend_from_slice(&block_align.to_le_bytes());
    out.extend_from_slice(&bits_per_sample.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_bytes.to_le_bytes());
    for &s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

fn build_recording_result(samples: &[i16], peak_level: u8) -> VoiceRecordingResult {
    let mut pcm_bytes = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        pcm_bytes.extend_from_slice(&s.to_le_bytes());
    }
    let wav_bytes = encode_pcm16_wav(samples, VOICE_SAMPLE_RATE);
    let duration_ms = ((samples.len() as u64) * 1000) / (VOICE_SAMPLE_RATE as u64);

    VoiceRecordingResult {
        sample_rate: VOICE_SAMPLE_RATE,
        duration_ms,
        pcm_base64: base64::engine::general_purpose::STANDARD.encode(&pcm_bytes),
        wav_base64: base64::engine::general_purpose::STANDARD.encode(&wav_bytes),
        peak_level,
    }
}

#[cfg(windows)]
fn record_windows_wave_in(
    stop_flag: &Arc<AtomicBool>,
    emit: &VoiceEventSink,
) -> Option<VoiceRecordingResult> {
    use std::mem::size_of;
    use windows_sys::Win32::Media::Audio::{
        waveInAddBuffer, waveInClose, waveInGetNumDevs, waveInOpen, waveInPrepareHeader,
        waveInReset, waveInStart, waveInStop, waveInUnprepareHeader, CALLBACK_NULL, HWAVEIN,
        WAVEFORMATEX, WAVEHDR, WAVE_FORMAT_PCM, WAVE_MAPPER, WHDR_DONE, WHDR_PREPARED,
    };

    unsafe {
        if waveInGetNumDevs() == 0 {
            emit(VoiceDictationEvent {
                status: "error".to_string(),
                text: None,
                detail: Some(
                    "No microphone device detected. Connect a microphone and enable Windows Microphone privacy access.".to_string(),
                ),
                level: Some(0),
            });
            return None;
        }

        let wfx = WAVEFORMATEX {
            wFormatTag: WAVE_FORMAT_PCM as u16,
            nChannels: 1,
            nSamplesPerSec: VOICE_SAMPLE_RATE,
            nAvgBytesPerSec: VOICE_SAMPLE_RATE * 2,
            nBlockAlign: 2,
            wBitsPerSample: 16,
            cbSize: 0,
        };

        let mut hwi: HWAVEIN = std::ptr::null_mut();
        let open_res = waveInOpen(
            &mut hwi,
            WAVE_MAPPER,
            &wfx,
            0,
            0,
            CALLBACK_NULL,
        );
        if open_res != 0 || hwi.is_null() {
            emit(VoiceDictationEvent {
                status: "error".to_string(),
                text: None,
                detail: Some(format!(
                    "Unable to open default microphone (code {open_res}). Check Windows Microphone access and recording device."
                )),
                level: Some(0),
            });
            return None;
        }

        let chunk_bytes = CHUNK_SAMPLES * 2;
        let mut backing_buffers: Vec<Box<[u8]>> = (0..RING_BUFFERS)
            .map(|_| vec![0u8; chunk_bytes].into_boxed_slice())
            .collect();
        let mut headers: Vec<Box<WAVEHDR>> = Vec::with_capacity(RING_BUFFERS);
        let hdr_size = size_of::<WAVEHDR>() as u32;

        for buf in &mut backing_buffers {
            let mut hdr = Box::new(WAVEHDR {
                lpData: buf.as_mut_ptr(),
                dwBufferLength: chunk_bytes as u32,
                dwBytesRecorded: 0,
                dwUser: 0,
                dwFlags: 0,
                dwLoops: 0,
                lpNext: std::ptr::null_mut(),
                reserved: 0,
            });
            let prep = waveInPrepareHeader(hwi, hdr.as_mut(), hdr_size);
            if prep != 0 {
                for prev in &mut headers {
                    let _ = waveInUnprepareHeader(hwi, prev.as_mut(), hdr_size);
                }
                let _ = waveInClose(hwi);
                emit(VoiceDictationEvent {
                    status: "error".to_string(),
                    text: None,
                    detail: Some(format!("Failed to prepare audio buffer (code {prep}).")),
                    level: Some(0),
                });
                return None;
            }
            let added = waveInAddBuffer(hwi, hdr.as_mut(), hdr_size);
            if added != 0 {
                let _ = waveInUnprepareHeader(hwi, hdr.as_mut(), hdr_size);
                for prev in &mut headers {
                    let _ = waveInUnprepareHeader(hwi, prev.as_mut(), hdr_size);
                }
                let _ = waveInClose(hwi);
                emit(VoiceDictationEvent {
                    status: "error".to_string(),
                    text: None,
                    detail: Some(format!("Failed to queue audio buffer (code {added}).")),
                    level: Some(0),
                });
                return None;
            }
            headers.push(hdr);
        }

        let start_res = waveInStart(hwi);
        if start_res != 0 {
            let _ = waveInReset(hwi);
            for hdr in &mut headers {
                let _ = waveInUnprepareHeader(hwi, hdr.as_mut(), hdr_size);
            }
            let _ = waveInClose(hwi);
            emit(VoiceDictationEvent {
                status: "error".to_string(),
                text: None,
                detail: Some(format!("Failed to start microphone capture (code {start_res}).")),
                level: Some(0),
            });
            return None;
        }

        emit(VoiceDictationEvent {
            status: "recording".to_string(),
            text: None,
            detail: Some("Recording voice (click red mic to transcribe)".to_string()),
            level: Some(0),
        });

        let mut all_samples: Vec<i16> = Vec::with_capacity(VOICE_SAMPLE_RATE as usize * 10);
        let mut peak_level: u8 = 0;
        let mut next_idx: usize = 0;
        let mut last_emit = Instant::now();

        while !stop_flag.load(Ordering::Acquire) && all_samples.len() < MAX_RECORD_SAMPLES {
            let mut drained_any = false;

            for _ in 0..RING_BUFFERS {
                let flags = headers[next_idx].dwFlags;
                if (flags & WHDR_DONE) == 0 {
                    break;
                }
                drained_any = true;

                let recorded_bytes = (headers[next_idx].dwBytesRecorded as usize).min(chunk_bytes);
                let sample_count = recorded_bytes / 2;
                if sample_count > 0 {
                    let bytes = &backing_buffers[next_idx][..sample_count * 2];
                    let start_len = all_samples.len();
                    for pair in bytes.chunks_exact(2) {
                        if all_samples.len() >= MAX_RECORD_SAMPLES {
                            break;
                        }
                        all_samples.push(i16::from_le_bytes([pair[0], pair[1]]));
                    }
                    let level = compute_pcm_rms_level(&all_samples[start_len..]);
                    peak_level = peak_level.max(level);
                    if last_emit.elapsed() >= Duration::from_millis(32) {
                        last_emit = Instant::now();
                        emit(VoiceDictationEvent {
                            status: "level".to_string(),
                            text: None,
                            detail: None,
                            level: Some(level),
                        });
                    }
                }

                headers[next_idx].dwFlags = flags & !WHDR_DONE;
                headers[next_idx].dwBytesRecorded = 0;
                let _ = waveInAddBuffer(hwi, headers[next_idx].as_mut(), hdr_size);
                next_idx = (next_idx + 1) % RING_BUFFERS;
            }

            if !drained_any {
                std::thread::sleep(Duration::from_millis(12));
            }
        }

        /* Flush the currently active partial buffer so the final spoken word is preserved. */
        let _ = waveInStop(hwi);
        let _ = waveInReset(hwi);

        for offset in 0..RING_BUFFERS {
            let idx = (next_idx + offset) % RING_BUFFERS;
            let flags = headers[idx].dwFlags;
            if (flags & WHDR_DONE) != 0 {
                let recorded_bytes = (headers[idx].dwBytesRecorded as usize).min(chunk_bytes);
                let sample_count = recorded_bytes / 2;
                if sample_count > 0 {
                    let bytes = &backing_buffers[idx][..sample_count * 2];
                    let start_len = all_samples.len();
                    for pair in bytes.chunks_exact(2) {
                        if all_samples.len() >= MAX_RECORD_SAMPLES {
                            break;
                        }
                        all_samples.push(i16::from_le_bytes([pair[0], pair[1]]));
                    }
                    let level = compute_pcm_rms_level(&all_samples[start_len..]);
                    peak_level = peak_level.max(level);
                }
            }
            if (flags & WHDR_PREPARED) != 0 {
                let _ = waveInUnprepareHeader(hwi, headers[idx].as_mut(), hdr_size);
            }
        }

        let _ = waveInClose(hwi);

        Some(build_recording_result(&all_samples, peak_level))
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
    Offline Windows SAPI WAV fallback used only when the device is completely
    offline before the local Whisper neural model has been cached once.
*/
pub fn transcribe_wav_offline(wav_base64: &str, language: Option<&str>) -> AxonResult<String> {
    if !cfg!(windows) {
        return Err(AxonError::ProcessFailed(
            "Offline Windows speech fallback is only available on Windows.".to_string(),
        ));
    }

    let wav_bytes = base64::engine::general_purpose::STANDARD
        .decode(wav_base64.trim())
        .map_err(|e| AxonError::InvalidInput(format!("Invalid WAV payload: {e}")))?;
    if wav_bytes.len() < 44 {
        return Ok(String::new());
    }

    let tmp_path = std::env::temp_dir().join(format!("axonweft-voice-{}.wav", uuid::Uuid::new_v4()));
    std::fs::write(&tmp_path, &wav_bytes)?;

    let clean_lang = language
        .map(str::trim)
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 20
                && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        .unwrap_or("en-US");

    let path_escaped = tmp_path.display().to_string().replace('\'', "''");
    let script = format!(
        r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Speech
$installed = @([System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers())
if ($installed.Count -eq 0) {{ exit 0 }}
$chosen = $installed | Where-Object {{ $_.Culture.Name -ieq '{clean_lang}' }} | Select-Object -First 1
if ($null -eq $chosen) {{ $chosen = $installed | Where-Object {{ $_.Culture.Name -ieq 'en-US' }} | Select-Object -First 1 }}
if ($null -eq $chosen) {{ $chosen = $installed[0] }}
$sre = New-Object System.Speech.Recognition.SpeechRecognitionEngine($chosen)
try {{
  $sre.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))
  $sre.SetInputToWaveFile('{path_escaped}')
  $chunks = New-Object System.Collections.Generic.List[string]
  while ($true) {{
    $res = $sre.Recognize()
    if ($null -eq $res) {{ break }}
    if (-not [string]::IsNullOrWhiteSpace($res.Text)) {{
      $chunks.Add($res.Text.Trim())
    }}
  }}
  [Console]::Out.WriteLine(($chunks -join ' '))
}} finally {{
  $sre.Dispose()
}}
"#
    );

    let encoded = encode_powershell_utf16le_base64(&script);
    let mut cmd = std::process::Command::new("powershell.exe");
    cmd.args([
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-ExecutionPolicy",
        "Bypass",
        "-EncodedCommand",
        &encoded,
    ]);
    configure_std_command(&mut cmd);
    let out = cmd.output();
    let _ = std::fs::remove_file(&tmp_path);

    let output = out?;
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_perceptual_rms_loudness_levels() {
        let silence = vec![0i16; 640];
        assert_eq!(compute_pcm_rms_level(&silence), 0);

        let quiet: Vec<i16> = (0..640)
            .map(|i| (((i as f64) * 0.2).sin() * 900.0) as i16)
            .collect();
        let normal: Vec<i16> = (0..640)
            .map(|i| (((i as f64) * 0.2).sin() * 4500.0) as i16)
            .collect();
        let loud: Vec<i16> = (0..640)
            .map(|i| (((i as f64) * 0.2).sin() * 14000.0) as i16)
            .collect();

        let l_quiet = compute_pcm_rms_level(&quiet);
        let l_normal = compute_pcm_rms_level(&normal);
        let l_loud = compute_pcm_rms_level(&loud);
        assert!(l_quiet > 0 && l_quiet < l_normal);
        assert!(l_normal < l_loud && l_loud <= 100);
    }

    #[test]
    fn encodes_valid_16khz_mono_pcm_wav_header() {
        let samples = vec![0i16, 1000, -1000, 2048];
        let wav = encode_pcm16_wav(&samples, VOICE_SAMPLE_RATE);
        assert_eq!(wav.len(), 44 + samples.len() * 2);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        assert_eq!(&wav[12..16], b"fmt ");
        assert_eq!(u16::from_le_bytes([wav[20], wav[21]]), 1);
        assert_eq!(u16::from_le_bytes([wav[22], wav[23]]), 1);
        assert_eq!(
            u32::from_le_bytes([wav[24], wav[25], wav[26], wav[27]]),
            VOICE_SAMPLE_RATE
        );
        assert_eq!(u16::from_le_bytes([wav[34], wav[35]]), 16);
        assert_eq!(&wav[36..40], b"data");
        assert_eq!(u32::from_le_bytes([wav[40], wav[41], wav[42], wav[43]]), 8);
    }

    #[test]
    fn starts_records_and_stops_cleanly_on_headless_or_mic_host() {
        let handle = std::thread::spawn(|| {
            let mgr = VoiceDictationManager::default();
            let events = Arc::new(Mutex::new(Vec::<VoiceDictationEvent>::new()));
            let events_sink = events.clone();
            let sink: VoiceEventSink = Arc::new(move |ev| {
                if let Ok(mut guard) = events_sink.lock() {
                    guard.push(ev);
                }
            });

            mgr.start_with_sink(sink)
                .expect("start voice recorder without tokio runtime");

            let wait_until = Instant::now() + Duration::from_secs(4);
            while Instant::now() < wait_until {
                let ready = events.lock().ok().is_some_and(|list| {
                    list.iter()
                        .any(|e| e.status == "recording" || e.status == "error")
                });
                if ready {
                    break;
                }
                std::thread::sleep(Duration::from_millis(25));
            }

            let captured = events.lock().expect("lock").clone();
            assert!(
                captured
                    .iter()
                    .any(|e| e.status == "recording" || e.status == "error"),
                "expected recording or graceful no-mic error event, got: {captured:?}"
            );

            let is_recording = captured.iter().any(|e| e.status == "recording");
            if is_recording {
                std::thread::sleep(Duration::from_millis(120));
                let result = mgr.stop_and_collect(None);
                assert!(result.is_some(), "expected recorded audio payload when mic active");
                let payload = result.unwrap();
                assert_eq!(payload.sample_rate, VOICE_SAMPLE_RATE);
                assert!(!payload.wav_base64.is_empty());
            } else {
                let _ = mgr.stop_and_collect(None);
            }
            assert!(mgr.stop_and_collect(None).is_none());
        });
        handle.join().expect("voice recorder thread must not panic");
    }
}
