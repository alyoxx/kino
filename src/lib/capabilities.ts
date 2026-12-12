export interface ClientCapabilities {
  containers: string[];
  video_codecs: string[];
  audio_codecs: string[];
  max_height: number;
  requested_quality: string;
  force_mode?: string;
}

export function detectBrowserCapabilities(
  requestedQuality = 'auto',
  forceMode?: string,
): ClientCapabilities {
  const video = document.createElement('video');
  const canPlay = (mime: string): boolean => {
    const basic = video.canPlayType(mime);
    const mse =
      typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function'
        ? MediaSource.isTypeSupported(mime)
        : false;
    return basic === 'probably' || basic === 'maybe' || mse;
  };

  const containers: string[] = [];
  if (canPlay('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')) {
    containers.push('mp4', 'm4v', 'mov');
  }
  if (canPlay('video/webm; codecs="vp9, opus"')) {
    containers.push('webm');
  }

  const video_codecs: string[] = [];
  if (canPlay('video/mp4; codecs="avc1.640028"')) video_codecs.push('h264');
  if (
    canPlay('video/mp4; codecs="hvc1.1.6.L120.90"') ||
    canPlay('video/mp4; codecs="hev1.1.6.L120.90"')
  ) {
    video_codecs.push('hevc');
  }
  if (canPlay('video/mp4; codecs="av01.0.08M.08"')) video_codecs.push('av1');
  if (canPlay('video/webm; codecs="vp9"')) video_codecs.push('vp9');

  const audio_codecs: string[] = [];
  if (canPlay('audio/mp4; codecs="mp4a.40.2"')) audio_codecs.push('aac');
  if (canPlay('audio/webm; codecs="opus"')) audio_codecs.push('opus');
  if (canPlay('audio/mpeg')) audio_codecs.push('mp3');
  if (canPlay('audio/flac')) audio_codecs.push('flac');

  return {
    containers,
    video_codecs,
    audio_codecs,
    max_height: Math.max(window.screen.height * (window.devicePixelRatio || 1), 1080),
    requested_quality: requestedQuality,
    force_mode: forceMode,
  };
}
