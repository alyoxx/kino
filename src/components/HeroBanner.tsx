import { useState } from 'react';
import { Play, Info } from 'lucide-react';
import { motion } from 'motion/react';
import type { MediaItem } from '../types';

interface HeroBannerProps {
  item: MediaItem;
  onPlay: (item: MediaItem) => void;
  onDetails: (item: MediaItem) => void;
}

export function HeroBanner({ item, onPlay, onDetails }: HeroBannerProps) {
  const [imgError, setImgError] = useState(false);

  const hasProgress = item.progress_sec > 2 && !item.completed;
  const resolutionLabel =
    item.height >= 2160 ? '4K UHD' : item.height >= 1080 ? '1080p HD' : `${item.height || 720}p`;

  return (
    <section className="relative w-full h-[76vh] min-h-[540px] max-h-[820px] overflow-hidden bg-[#070709]">
      {!imgError && item.backdrop_url ? (
        <img
          src={item.backdrop_url}
          alt={item.title}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.01]"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-zinc-900 via-[#0e1118] to-[#070709]" />
      )}

      {/* Measured contrast scrims ensuring >= 4.5:1 text legibility */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#070709] via-[#070709]/45 to-black/30" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#070709]/95 via-[#070709]/50 to-transparent" />

      <motion.div
        initial={{ opacity: 0, y: 14 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        className="relative z-10 h-full max-w-[1440px] mx-auto px-6 md:px-12 flex flex-col justify-end pb-14 md:pb-18"
      >
        <div className="max-w-2xl">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300 mb-3 tabular-nums">
            <span className="text-amber-400 font-semibold">
              {item.media_type === 'episode' && item.series_name
                ? `${item.series_name} · S${String(item.season_number || 1).padStart(2, '0')}E${String(item.episode_number || 1).padStart(2, '0')}`
                : 'Featured Feature'}
            </span>
            {item.year ? (
              <>
                <span aria-hidden="true" className="text-zinc-500">·</span>
                <span>{item.year}</span>
              </>
            ) : null}
            <span aria-hidden="true" className="text-zinc-500">·</span>
            <span>{item.genres}</span>
            <span aria-hidden="true" className="text-zinc-500">·</span>
            <span className="font-mono text-[11px] text-zinc-300">
              {resolutionLabel} {item.video_codec.toUpperCase()}
            </span>
          </div>

          <h1 className="text-4xl md:text-6xl font-bold tracking-tight text-white [text-wrap:balance] leading-[1.06]">
            {item.title}
          </h1>

          <p className="mt-4 text-sm md:text-base text-zinc-300/95 leading-relaxed max-w-xl line-clamp-3">
            {item.overview}
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onPlay(item)}
              className="inline-flex items-center gap-2.5 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm px-6 py-3 transition-transform active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4 fill-zinc-950" />
              <span>{hasProgress ? 'Resume' : 'Play'}</span>
            </button>

            <button
              type="button"
              onClick={() => onDetails(item)}
              className="inline-flex items-center gap-2 rounded-xl kino-glass border border-white/15 hover:border-white/30 text-white font-medium text-sm px-5 py-3 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Info className="w-4 h-4 text-zinc-300" />
              <span>Details</span>
            </button>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
