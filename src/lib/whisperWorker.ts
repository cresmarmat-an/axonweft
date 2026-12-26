import { env, pipeline } from '@huggingface/transformers';

/*
    Dedicated Web Worker running local quantized Whisper neural speech-to-text
    via ONNX Runtime Web (WASM). Uses single-threaded WASM so WebView2 does not
    require COOP/COEP SharedArrayBuffer headers, and caches model weights in
    the browser Cache API so subsequent transcriptions run 100% offline.
*/

env.allowLocalModels = false;
env.useBrowserCache = true;
if (env.backends?.onnx?.wasm) {
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
}

const DEFAULT_MODEL_ID = 'Xenova/whisper-tiny.en';

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>
) => Promise<{ text?: string } | Array<{ text?: string }>>;

let activeModelId: string | null = null;
let pipelinePromise: Promise<AsrPipeline> | null = null;

interface ProgressPayload {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

interface WorkerRequest {
  id: number;
  type: 'warmup' | 'transcribe';
  modelId?: string;
  audio?: Float32Array;
}

function postProgress(id: number, message: string, percent: number | null) {
  self.postMessage({ id, type: 'progress', message, percent });
}

async function getTranscriber(reqId: number, requestedModel?: string): Promise<AsrPipeline> {
  const targetModel = requestedModel?.trim() || DEFAULT_MODEL_ID;
  if (!pipelinePromise || activeModelId !== targetModel) {
    activeModelId = targetModel;
    const fileProgress = new Map<string, { loaded: number; total: number }>();
    const load = (async () => {
      postProgress(reqId, `Loading ${targetModel.replace('Xenova/', '')}...`, 5);
      const asr = await pipeline('automatic-speech-recognition', targetModel, {
        dtype: 'q8',
        device: 'wasm',
        progress_callback: (info: ProgressPayload) => {
          if (info.status === 'progress' && info.file) {
            const total = typeof info.total === 'number' && info.total > 0 ? info.total : 0;
            const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
            if (total > 0) {
              fileProgress.set(info.file, { loaded, total });
              let sumLoaded = 0;
              let sumTotal = 0;
              for (const entry of fileProgress.values()) {
                sumLoaded += entry.loaded;
                sumTotal += entry.total;
              }
              const pct = sumTotal > 0 ? Math.min(99, Math.round((sumLoaded / sumTotal) * 100)) : null;
              postProgress(
                reqId,
                pct !== null ? `Downloading speech model (${pct}%)...` : 'Downloading speech model...',
                pct
              );
            } else if (typeof info.progress === 'number') {
              const pct = Math.min(99, Math.round(info.progress));
              postProgress(reqId, `Downloading speech model (${pct}%)...`, pct);
            }
          } else if (info.status === 'ready') {
            postProgress(reqId, 'Speech model ready', 100);
          }
        },
      });
      return asr as unknown as AsrPipeline;
    })();

    pipelinePromise = load.catch((err) => {
      pipelinePromise = null;
      activeModelId = null;
      throw err;
    });
  }
  return pipelinePromise;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, type, audio, modelId } = event.data;
  try {
    const transcriber = await getTranscriber(id, modelId);
    if (type === 'warmup') {
      self.postMessage({ id, type: 'result', text: '' });
      return;
    }

    if (!audio || audio.length === 0) {
      self.postMessage({ id, type: 'result', text: '' });
      return;
    }

    postProgress(id, 'Converting voice to text...', null);
    const output = await transcriber(audio, {
      chunk_length_s: 30,
      stride_length_s: 5,
      return_timestamps: false,
    });

    const rawText = Array.isArray(output)
      ? output.map((item) => item?.text ?? '').join(' ')
      : (output?.text ?? '');

    self.postMessage({ id, type: 'result', text: rawText.trim() });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({ id, type: 'error', error: message });
  }
};
