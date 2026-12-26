import type { ChatAttachment } from '../types/domain';

/*
    Extract evenly-spaced PNG key-frames from a local video file (.mp4 / .webm)
    so vision-capable AI models can inspect animations, screen recordings, and
    visual regressions without uploading huge raw video files.
*/
export async function extractVideoKeyFrames(
  file: File,
  frameCount = 4
): Promise<ChatAttachment[]> {
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement('video');
    video.src = url;
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error('Could not decode video metadata'));
    });

    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    const width = Math.min(960, video.videoWidth || 640);
    const height = Math.round(width * ((video.videoHeight || 360) / Math.max(1, video.videoWidth || 640)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return [];

    const count = Math.max(1, Math.min(6, frameCount));
    const attachments: ChatAttachment[] = [];
    for (let i = 0; i < count; i++) {
      const targetTime = Math.min(duration - 0.05, Math.max(0, ((i + 0.5) / count) * duration));
      await new Promise<void>((resolve) => {
        const done = () => {
          video.removeEventListener('seeked', done);
          resolve();
        };
        video.addEventListener('seeked', done);
        video.currentTime = targetTime;
      });
      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/png');
      const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
      attachments.push({
        id: `vid-frame-${Date.now().toString(36)}-${i}`,
        name: `${file.name} @ ${targetTime.toFixed(1)}s.png`,
        path: `video-frame://${file.name}#t=${targetTime.toFixed(1)}`,
        mimeType: 'image/png',
        isImage: true,
        byteSize: Math.round((b64.length * 3) / 4),
        base64Data: b64,
        textExcerpt: null,
      });
    }
    return attachments;
  } finally {
    URL.revokeObjectURL(url);
  }
}
