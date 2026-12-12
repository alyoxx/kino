import { Play, Plus, Check, X, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import type { MediaItem } from '../types';

interface MediaModalProps {
  item: MediaItem;
  inWatchlist: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onPlay: (item: MediaItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
  onMatchMetadata: (item: MediaItem) => void;
}

export function MediaModal({
  item,
  inWatchlist,
  isAdmin,
  onClose,
  onPlay,
  onToggleWatchlist,
  onMatchMetadata,
}: MediaModalProps) {
  const hasProgress = item.progress_sec > 2 && !item.completed;
  const mbps = item.bitrate > 0 ? (item.bitrate / 1_000_000).toFixed(1) : '1.2';
  const sizeMB = item.file_size > 0 ? (item.file_size / (1024 * 1024)).toFixed(1) : '—';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 md:p-8"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-3xl rounded-2xl overflow-hidden bg-[#0D0E14] border border-white/15 shadow-2xl"
      >
        <div className="relative h-64 sm:h-80 w-full overflow-hidden bg-zinc-900">
          {item.backdrop_url && (
            <img
              src={item.backdrop_url}
              alt={item.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0D0E14] via-[#0D0E14]/45 to-black/35" />

          <button
            type="button"
            aria-label="Close details"
            onClick={onClose}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/60 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="absolute bottom-6 left-6 right-6">
            <div className="text-xs font-medium text-zinc-300 mb-1.5 tabular-nums">
              {item.media_type === 'episode' && item.series_name
                ? `${item.series_name} · Season ${item.season_number || 1} Episode ${item.episode_number || 1}`
                : item.genres}
              {item.year ? ` · ${item.year}` : ''}
            </div>
            <h2 className="text-3xl font-bold tracking-tight text-white">{item.title}</h2>
          </div>
        </div>

        <div className="p-6 md:p-8 space-y-6">
          <p className="text-sm md:text-base text-zinc-300 leading-relaxed">{item.overview}</p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 py-4 border-y border-white/10 text-xs">
            <div>
              <div className="text-zinc-500 mb-1">Container</div>
              <div className="font-mono font-medium text-white uppercase">{item.container || 'MP4'}</div>
            </div>
            <div>
              <div className="text-zinc-500 mb-1">Video Stream</div>
              <div className="font-mono font-medium text-white tabular-nums">
                {item.video_codec.toUpperCase()} · {item.width}×{item.height}
              </div>
            </div>
            <div>
              <div className="text-zinc-500 mb-1">Audio Stream</div>
              <div className="font-mono font-medium text-white uppercase">{item.audio_codec || 'AAC'}</div>
            </div>
            <div>
              <div className="text-zinc-500 mb-1">Bitrate / Size</div>
              <div className="font-mono font-medium text-white tabular-nums">
                {mbps} Mbps · {sizeMB} MB
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => onPlay(item)}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs px-6 py-2.5 transition-all cursor-pointer shadow-lg shadow-rose-950/30"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>{hasProgress ? 'Resume Playback' : 'Play Now'}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleWatchlist(item)}
                className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-white font-medium text-xs px-4 py-2.5 transition-all cursor-pointer"
              >
                {inWatchlist ? <Check className="w-3.5 h-3.5 text-rose-400" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{inWatchlist ? 'In My List' : 'Add to List'}</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onMatchMetadata(item)}
                  className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-zinc-200 font-medium text-xs px-4 py-2.5 transition-all cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                  <span>Edit / Match Metadata</span>
                </button>
              )}
            </div>

            <span className="text-xs font-mono text-zinc-500 truncate max-w-[200px]">
              {item.original_title || item.file_path.split('/').pop()}
            </span>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
