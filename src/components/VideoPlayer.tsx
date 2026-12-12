import { useEffect, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  ArrowLeft,
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize,
  Minimize,
  Captions,
  SlidersHorizontal,
  Activity,
  RotateCcw,
  RotateCw,
} from 'lucide-react';
import type { MediaItem, PlaybackNegotiation } from '../types';
import { detectBrowserCapabilities } from '../lib/capabilities';
import { kinoApi } from '../lib/api';

interface VideoPlayerProps {
  item: MediaItem;
  token: string;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5, 2];
const QUALITY_OPTIONS = [
  { id: 'auto', label: 'Auto (Smart)' },
  { id: 'original', label: 'Original' },
  { id: '1080p', label: '1080p Transcode' },
  { id: '720p', label: '720p Transcode' },
  { id: '480p', label: '480p Transcode' },
];

export function VideoPlayer({ item, token, onClose }: VideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [negotiation, setNegotiation] = useState<PlaybackNegotiation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(item.duration || 0);
  const [speed, setSpeed] = useState(1);
  const [quality, setQuality] = useState('auto');
  const [captionsOn, setCaptionsOn] = useState(true);
  const [showInfo, setShowInfo] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [controlsVisible, setControlsVisible] = useState(true);

  const hideTimerRef = useRef<number | null>(null);
  const negotiationRef = useRef<PlaybackNegotiation | null>(null);
  negotiationRef.current = negotiation;

  const scheduleHideControls = () => {
    setControlsVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false);
      }
    }, 3000);
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    const startPlayback = async () => {
      try {
        const caps = detectBrowserCapabilities(quality);
        const res = await kinoApi.negotiatePlayback(token, item.id, caps);
        if (!active) return;
        setNegotiation(res);
      } catch (err) {
        if (active) {
          setError(err instanceof Error ? err.message : 'Failed to negotiate playback');
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    startPlayback();
    return () => {
      active = false;
    };
  }, [item.id, quality, token]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !negotiation) return;

    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    const authedURL = `${negotiation.stream_url}${negotiation.stream_url.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
    const resumeTime = item.progress_sec > 2 && !item.completed ? item.progress_sec : 0;

    if (negotiation.play_mode === 'transcode' && Hls.isSupported()) {
      const hls = new Hls({
        xhrSetup: (xhr) => {
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        },
      });
      hlsRef.current = hls;
      hls.loadSource(authedURL);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (resumeTime > 0) video.currentTime = resumeTime;
        video.play().catch(() => {});
      });
    } else {
      video.src = authedURL;
      const onLoaded = () => {
        if (resumeTime > 0 && Number.isFinite(video.duration) && resumeTime < video.duration) {
          video.currentTime = resumeTime;
        }
        video.play().catch(() => {});
      };
      video.addEventListener('loadedmetadata', onLoaded, { once: true });
    }

    return () => {
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
    };
  }, [negotiation, token, item.progress_sec, item.completed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = speed;
  }, [speed]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    for (let i = 0; i < video.textTracks.length; i++) {
      video.textTracks[i].mode = captionsOn ? 'showing' : 'hidden';
    }
  }, [captionsOn, negotiation]);

  // Periodic watch progress & active stream heartbeat
  useEffect(() => {
    const timer = window.setInterval(() => {
      const video = videoRef.current;
      const neg = negotiationRef.current;
      if (!video || !neg || video.paused) return;
      kinoApi
        .saveProgress(token, {
          media_id: item.id,
          session_id: neg.session_id,
          play_mode: neg.play_mode,
          quality: neg.target_quality,
          position_sec: video.currentTime,
          duration_sec: video.duration || item.duration,
        })
        .catch(() => {});
    }, 5000);

    return () => {
      window.clearInterval(timer);
      const video = videoRef.current;
      const neg = negotiationRef.current;
      if (neg) {
        kinoApi
          .saveProgress(token, {
            media_id: item.id,
            session_id: neg.session_id,
            play_mode: neg.play_mode,
            quality: neg.target_quality,
            position_sec: video?.currentTime || 0,
            duration_sec: video?.duration || item.duration,
            stopped: true,
          })
          .catch(() => {});
      }
    };
  }, [item.id, item.duration, token]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const video = videoRef.current;
      if (!video) return;
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === ' ') {
        e.preventDefault();
        if (video.paused) video.play().catch(() => {});
        else video.pause();
      } else if (e.key === 'ArrowRight') {
        video.currentTime = Math.min(video.duration || 0, video.currentTime + 10);
      } else if (e.key === 'ArrowLeft') {
        video.currentTime = Math.max(0, video.currentTime - 10);
      } else if (e.key.toLowerCase() === 'm') {
        video.muted = !video.muted;
        setMuted(video.muted);
      } else if (e.key.toLowerCase() === 'f') {
        toggleFullscreen();
      }
      scheduleHideControls();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement && containerRef.current) {
      containerRef.current.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const togglePlay = () => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => {});
    else video.pause();
  };

  const modeDisplay =
    negotiation?.play_mode === 'direct_play'
      ? { label: 'Direct Play', tone: 'text-emerald-400' }
      : negotiation?.play_mode === 'direct_stream'
        ? { label: 'Direct Stream', tone: 'text-sky-400' }
        : { label: 'Transcode', tone: 'text-amber-400' };

  return (
    <div
      ref={containerRef}
      onMouseMove={scheduleHideControls}
      className="fixed inset-0 z-50 bg-black flex flex-col justify-between select-none"
    >
      <video
        ref={videoRef}
        crossOrigin="anonymous"
        playsInline
        onClick={togglePlay}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={() => {
          if (videoRef.current) setCurrentTime(videoRef.current.currentTime);
        }}
        onLoadedMetadata={() => {
          if (videoRef.current && Number.isFinite(videoRef.current.duration)) {
            setDuration(videoRef.current.duration);
          }
        }}
        className="w-full h-full object-contain cursor-pointer"
      >
        {negotiation?.subtitles.map((sub) => (
          <track
            key={sub.id}
            kind="subtitles"
            label={sub.label}
            srcLang={sub.language}
            src={`${sub.url}?token=${encodeURIComponent(token)}`}
            default
          />
        ))}
      </video>

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 pointer-events-none">
          <div className="text-sm font-medium text-zinc-200">Negotiating optimal stream...</div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-6 text-center">
          <p className="text-sm text-red-300 mb-4">{error}</p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl bg-white text-zinc-950 text-xs font-semibold px-4 py-2 cursor-pointer"
          >
            Return to Library
          </button>
        </div>
      )}

      {/* Top Overlay */}
      <div
        className={`absolute top-0 inset-x-0 p-5 md:p-7 bg-gradient-to-b from-black/80 to-transparent flex items-center justify-between transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={onClose}
            className="w-10 h-10 rounded-full kino-glass border border-white/15 flex items-center justify-center text-white hover:bg-white/15 transition-colors cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-base md:text-lg font-semibold text-white truncate">{item.title}</h2>
            <p className="text-xs text-zinc-400 truncate">
              {item.series_name
                ? `${item.series_name} · S${item.season_number || 1}E${item.episode_number || 1}`
                : item.genres}
            </p>
          </div>
        </div>

        {/* Subtle Playback Info Badge */}
        {negotiation && (
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              className="inline-flex items-center gap-2 rounded-xl kino-glass border border-white/15 px-3.5 py-2 text-xs font-medium text-white hover:border-white/30 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Activity className={`w-3.5 h-3.5 ${modeDisplay.tone}`} />
              <span>{modeDisplay.label}</span>
              <span className="text-zinc-400 font-mono">{negotiation.target_quality}</span>
            </button>

            {showInfo && (
              <div className="absolute right-0 mt-2 w-72 rounded-xl kino-glass border border-white/15 p-4 text-xs shadow-2xl space-y-2.5">
                <div className="font-semibold text-white">Playback Diagnostics</div>
                <div className="flex justify-between text-zinc-300">
                  <span className="text-zinc-500">Mode</span>
                  <span className={`font-medium ${modeDisplay.tone}`}>{modeDisplay.label}</span>
                </div>
                <div className="flex justify-between text-zinc-300 font-mono">
                  <span className="text-zinc-500 font-sans">Container</span>
                  <span>{negotiation.container.toUpperCase()}</span>
                </div>
                <div className="flex justify-between text-zinc-300 font-mono">
                  <span className="text-zinc-500 font-sans">Codecs</span>
                  <span>
                    {negotiation.video_codec.toUpperCase()} / {negotiation.audio_codec.toUpperCase()}
                  </span>
                </div>
                <div className="flex justify-between text-zinc-300 font-mono">
                  <span className="text-zinc-500 font-sans">HW Accel</span>
                  <span>{negotiation.hw_accel}</span>
                </div>
                <p className="pt-2 border-t border-white/10 text-[11px] text-zinc-400 leading-relaxed">
                  {negotiation.reason}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <div
        className={`absolute bottom-0 inset-x-0 p-5 md:p-7 bg-gradient-to-t from-black/90 via-black/55 to-transparent transition-opacity duration-200 ${
          controlsVisible ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Scrubber */}
        <div className="mb-4 flex items-center gap-3">
          <span className="text-xs font-mono text-zinc-300 tabular-nums w-12">
            {formatTime(currentTime)}
          </span>
          <input
            type="range"
            min={0}
            max={duration || 100}
            step={0.1}
            value={currentTime}
            onChange={(e) => {
              const t = Number(e.target.value);
              setCurrentTime(t);
              if (videoRef.current) videoRef.current.currentTime = t;
            }}
            className="w-full h-1.5 accent-amber-400 bg-white/20 rounded-lg cursor-pointer"
          />
          <span className="text-xs font-mono text-zinc-400 tabular-nums w-12 text-right">
            {formatTime(duration)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label={playing ? 'Pause' : 'Play'}
              onClick={togglePlay}
              className="w-10 h-10 rounded-full bg-white text-zinc-950 flex items-center justify-center hover:bg-zinc-200 transition-colors cursor-pointer"
            >
              {playing ? <Pause className="w-4 h-4 fill-zinc-950" /> : <Play className="w-4 h-4 fill-zinc-950 ml-0.5" />}
            </button>

            <button
              type="button"
              aria-label="Rewind 10 seconds"
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 10);
              }}
              className="w-10 h-10 rounded-lg hover:bg-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label="Forward 10 seconds"
              onClick={() => {
                if (videoRef.current) videoRef.current.currentTime = Math.min(duration, videoRef.current.currentTime + 10);
              }}
              className="w-10 h-10 rounded-lg hover:bg-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
            </button>

            <button
              type="button"
              aria-label={muted ? 'Unmute' : 'Mute'}
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.muted = !videoRef.current.muted;
                  setMuted(videoRef.current.muted);
                }
              }}
              className="w-10 h-10 rounded-lg hover:bg-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>

          <div className="flex items-center gap-2 relative">
            {negotiation && negotiation.subtitles.length > 0 && (
              <button
                type="button"
                onClick={() => setCaptionsOn((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium border transition-colors cursor-pointer ${
                  captionsOn
                    ? 'bg-amber-400/20 border-amber-400/60 text-amber-200'
                    : 'bg-white/5 border-white/10 text-zinc-300'
                }`}
              >
                <Captions className="w-4 h-4" />
                <span>Subtitles</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowSettings((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 px-3 py-2 text-xs font-medium text-white transition-colors cursor-pointer"
            >
              <SlidersHorizontal className="w-4 h-4" />
              <span className="font-mono">{speed}x · {quality}</span>
            </button>

            {showSettings && (
              <div className="absolute bottom-14 right-10 w-64 rounded-xl kino-glass border border-white/15 p-4 space-y-4 shadow-2xl">
                <div>
                  <div className="text-[11px] font-medium text-zinc-400 mb-2">Stream Quality</div>
                  <div className="space-y-1">
                    {QUALITY_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setQuality(opt.id);
                          setShowSettings(false);
                        }}
                        className={`w-full text-left px-3 py-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                          quality === opt.id
                            ? 'bg-amber-400 text-zinc-950 font-semibold'
                            : 'text-zinc-200 hover:bg-white/10'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-3 border-t border-white/10">
                  <div className="text-[11px] font-medium text-zinc-400 mb-2">Playback Speed</div>
                  <div className="flex gap-1">
                    {SPEED_OPTIONS.map((sp) => (
                      <button
                        key={sp}
                        type="button"
                        onClick={() => setSpeed(sp)}
                        className={`flex-1 py-1.5 rounded-lg text-xs font-mono transition-colors cursor-pointer ${
                          speed === sp
                            ? 'bg-white text-zinc-950 font-semibold'
                            : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                        }`}
                      >
                        {sp}x
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <button
              type="button"
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              onClick={toggleFullscreen}
              className="w-10 h-10 rounded-lg hover:bg-white/10 flex items-center justify-center text-white transition-colors cursor-pointer"
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
