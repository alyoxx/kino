import { useEffect, useRef, useState, type CSSProperties } from 'react';
import '@videojs/react/video/skin.css';
import { VideoPlayer as VjsPlayer, VideoSkin, Video } from '@videojs/react/video';
import Hls from 'hls.js';
import { ArrowLeft, SlidersHorizontal, Activity } from 'lucide-react';
import type { MediaItem, PlaybackNegotiation } from '../types';
import { detectBrowserCapabilities } from '../lib/capabilities';
import { kinoApi } from '../lib/api';

interface VideoPlayerProps {
  item: MediaItem;
  token: string;
  onClose: () => void;
}

const QUALITY_OPTIONS = [
  { id: 'auto', label: 'Auto (Smart)' },
  { id: 'original', label: 'Original' },
  { id: '1080p', label: '1080p Transcode' },
  { id: '720p', label: '720p Transcode' },
  { id: '480p', label: '480p Transcode' },
];

export function VideoPlayer({ item, token, onClose }: VideoPlayerProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [negotiation, setNegotiation] = useState<PlaybackNegotiation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quality, setQuality] = useState('auto');
  const [showInfo, setShowInfo] = useState(false);
  const [showQuality, setShowQuality] = useState(false);
  const [headerVisible, setHeaderVisible] = useState(true);

  const hideTimerRef = useRef<number | null>(null);
  const negotiationRef = useRef<PlaybackNegotiation | null>(null);
  negotiationRef.current = negotiation;

  const scheduleHideHeader = () => {
    setHeaderVisible(true);
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    hideTimerRef.current = window.setTimeout(() => {
      if (videoRef.current && !videoRef.current.paused) {
        setHeaderVisible(false);
      }
    }, 3200);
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

    const authedURL = `${negotiation.stream_url}${
      negotiation.stream_url.includes('?') ? '&' : '?'
    }token=${encodeURIComponent(token)}`;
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

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
      scheduleHideHeader();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const modeDisplay =
    negotiation?.play_mode === 'direct_play'
      ? { label: 'Direct Play', tone: 'text-emerald-400' }
      : negotiation?.play_mode === 'direct_stream'
        ? { label: 'Direct Stream', tone: 'text-sky-400' }
        : { label: 'Transcode', tone: 'text-rose-400' };

  const skinVars = {
    width: '100%',
    height: '100%',
    '--media-accent-color': '#E11D48',
    '--media-accent-text-color': '#FFFFFF',
    '--media-border-color': 'transparent',
    '--media-border-radius': '0px',
    '--media-font-family': 'var(--font-sans)',
    '--media-object-fit': 'contain',
  } as CSSProperties;

  return (
    <div
      onMouseMove={scheduleHideHeader}
      className="fixed inset-0 z-50 bg-black flex flex-col justify-center select-none"
    >
      <VjsPlayer title={item.title} poster={item.backdrop_url || item.poster_url}>
        <VideoSkin style={skinVars}>
          <Video
            ref={videoRef}
            crossOrigin="anonymous"
            playsInline
            onPlay={() => scheduleHideHeader()}
            onPause={() => setHeaderVisible(true)}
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
          </Video>
        </VideoSkin>
      </VjsPlayer>

      {loading && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/60 pointer-events-none">
          <div className="rounded-full kino-glass border border-white/15 px-5 py-2.5 text-xs font-medium text-zinc-200">
            Negotiating optimal stream...
          </div>
        </div>
      )}

      {error && (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/85 p-6 text-center z-20">
          <p className="text-sm text-rose-300 mb-4">{error}</p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full bg-white text-zinc-950 text-xs font-semibold px-5 py-2.5 cursor-pointer"
          >
            Return to Library
          </button>
        </div>
      )}

      {/* Slim Translucent Top Header Overlay */}
      <div
        className={`pointer-events-none absolute top-0 inset-x-0 z-10 px-5 py-4 md:px-8 bg-gradient-to-b from-black/80 via-black/35 to-transparent flex items-center justify-between gap-4 transition-opacity duration-300 ${
          headerVisible ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div className="pointer-events-auto flex items-center gap-3.5 min-w-0">
          <button
            type="button"
            onClick={onClose}
            aria-label="Back to library"
            className="w-9 h-9 rounded-full kino-glass border border-white/15 flex items-center justify-center text-white hover:bg-white/15 transition-all cursor-pointer shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm md:text-base font-semibold text-white truncate">{item.title}</h2>
            <p className="text-[11px] text-zinc-300/80 truncate">
              {item.series_name
                ? `${item.series_name} · S${item.season_number || 1}E${item.episode_number || 1}`
                : item.genres}
            </p>
          </div>
        </div>

        <div className="pointer-events-auto flex items-center gap-2 shrink-0 relative">
          <button
            type="button"
            onClick={() => {
              setShowQuality((v) => !v);
              setShowInfo(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-full kino-glass border border-white/15 px-3.5 py-1.5 text-xs font-medium text-white hover:border-white/30 transition-all cursor-pointer"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zinc-300" />
            <span className="font-mono">{quality}</span>
          </button>

          {negotiation && (
            <button
              type="button"
              onClick={() => {
                setShowInfo((v) => !v);
                setShowQuality(false);
              }}
              className="inline-flex items-center gap-2 rounded-full kino-glass border border-white/15 px-3.5 py-1.5 text-xs font-medium text-white hover:border-white/30 transition-all cursor-pointer whitespace-nowrap"
            >
              <Activity className={`w-3.5 h-3.5 ${modeDisplay.tone}`} />
              <span>{modeDisplay.label}</span>
              <span className="text-zinc-400 font-mono">{negotiation.target_quality}</span>
            </button>
          )}

          {showQuality && (
            <div className="absolute right-0 top-12 w-52 rounded-2xl kino-glass border border-white/15 p-2 shadow-2xl space-y-1">
              <div className="px-3 py-1 text-[11px] font-medium text-zinc-400">Stream Quality</div>
              {QUALITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setQuality(opt.id);
                    setShowQuality(false);
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer ${
                    quality === opt.id
                      ? 'bg-rose-600 text-white font-semibold'
                      : 'text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          )}

          {showInfo && negotiation && (
            <div className="absolute right-0 top-12 w-72 rounded-2xl kino-glass border border-white/15 p-4 text-xs shadow-2xl space-y-2.5">
              <div className="font-semibold text-white">Video.js v10 · Playback Diagnostics</div>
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
      </div>
    </div>
  );
}
