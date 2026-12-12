import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Plus, Check, Film, Star } from 'lucide-react';
import type { MediaItem, TVMazeDiscoverItem } from '../types';

interface LibraryCarouselProps {
  title: string;
  subtitle?: string;
  items: MediaItem[];
  watchlistIds: string[];
  variant?: 'poster' | 'landscape' | 'ranked';
  onPlay: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
}

export function PosterCarousel({
  title,
  subtitle,
  items,
  watchlistIds,
  variant = 'poster',
  onPlay,
  onSelect,
  onToggleWatchlist,
}: LibraryCarouselProps) {
  const railRef = useRef<HTMLDivElement>(null);

  if (items.length === 0) return null;

  const scrollRail = (dir: 'left' | 'right') => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.round(el.clientWidth * 0.78);
    el.scrollBy({ left: dir === 'left' ? -offset : offset, behavior: 'smooth' });
  };

  return (
    <section className="max-w-[1440px] mx-auto px-6 md:px-12 py-4">
      <div className="flex items-end justify-between mb-4">
        <div>
          <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">{title}</h2>
          {subtitle && <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Scroll ${title} left`}
            onClick={() => scrollRail('left')}
            className="w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-300 transition-all cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${title} right`}
            onClick={() => scrollRail('right')}
            className="w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-300 transition-all cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="flex gap-4 md:gap-5 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {items.map((item, idx) => (
          <MediaCard
            key={item.id}
            item={item}
            rank={variant === 'ranked' ? idx + 1 : undefined}
            landscape={variant === 'landscape'}
            inWatchlist={watchlistIds.includes(item.id)}
            onPlay={onPlay}
            onSelect={onSelect}
            onToggleWatchlist={onToggleWatchlist}
          />
        ))}
      </div>
    </section>
  );
}

interface TVMazeCarouselProps {
  title: string;
  subtitle?: string;
  items: TVMazeDiscoverItem[];
  variant?: 'poster' | 'ranked';
  onSelect: (show: TVMazeDiscoverItem) => void;
}

export function TVMazeCarousel({
  title,
  subtitle,
  items,
  variant = 'poster',
  onSelect,
}: TVMazeCarouselProps) {
  const railRef = useRef<HTMLDivElement>(null);

  if (items.length === 0) return null;

  const scrollRail = (dir: 'left' | 'right') => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.round(el.clientWidth * 0.78);
    el.scrollBy({ left: dir === 'left' ? -offset : offset, behavior: 'smooth' });
  };

  return (
    <section className="max-w-[1440px] mx-auto px-6 md:px-12 py-4">
      <div className="flex items-end justify-between mb-4">
        <div>
          <h2 className="text-lg md:text-xl font-bold tracking-tight text-white">{title}</h2>
          {subtitle && <p className="text-xs text-zinc-400 mt-0.5">{subtitle}</p>}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Scroll ${title} left`}
            onClick={() => scrollRail('left')}
            className="w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-300 transition-all cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${title} right`}
            onClick={() => scrollRail('right')}
            className="w-8 h-8 rounded-full bg-white/[0.04] hover:bg-white/[0.1] border border-white/[0.08] flex items-center justify-center text-zinc-300 transition-all cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="flex gap-4 md:gap-5 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {items.map((show, idx) => (
          <TVMazeCard
            key={show.id}
            show={show}
            rank={variant === 'ranked' ? idx + 1 : undefined}
            onSelect={onSelect}
          />
        ))}
      </div>
    </section>
  );
}

function TVMazeCard({
  show,
  rank,
  onSelect,
}: {
  show: TVMazeDiscoverItem;
  rank?: number;
  onSelect: (show: TVMazeDiscoverItem) => void;
}) {
  const [imgError, setImgError] = useState(false);

  return (
    <article
      className={`group shrink-0 flex ${
        rank ? 'items-end gap-1 w-[224px] sm:w-[244px]' : 'flex-col w-[168px] sm:w-[192px]'
      }`}
    >
      {rank !== undefined && (
        <div
          aria-hidden="true"
          className="text-[84px] leading-none font-extrabold tracking-tighter text-white/14 select-none -mr-2.5 pb-7 font-display tabular-nums"
        >
          {rank}
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <div
          role="button"
          tabIndex={0}
          onClick={() => onSelect(show)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect(show);
            }
          }}
          className="relative w-full aspect-[2/3] rounded-2xl overflow-hidden bg-[#0C0D14] border border-white/[0.08] transition-all duration-300 ease-out group-hover:scale-[1.03] group-hover:border-white/20 group-focus-visible:ring-2 group-focus-visible:ring-rose-500 cursor-pointer shadow-xl shadow-black/40"
        >
          {!imgError && show.poster_url ? (
            <img
              src={show.poster_url}
              alt={show.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-zinc-800 to-[#08090D] flex flex-col items-center justify-center p-4 text-center">
              <Film className="w-7 h-7 text-zinc-500 mb-2" />
              <span className="text-xs font-medium text-zinc-300 line-clamp-2">{show.title}</span>
            </div>
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-between p-3">
            <span className="text-[11px] font-medium text-zinc-200 truncate pr-2">
              {show.network}
            </span>
            <span className="w-9 h-9 rounded-full bg-rose-600 text-white flex items-center justify-center shadow-lg shrink-0">
              <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
            </span>
          </div>
        </div>

        <div className="mt-2.5 px-0.5">
          <h3 className="text-sm font-semibold text-white truncate">{show.title}</h3>
          <div className="mt-0.5 flex items-center gap-1.5 text-xs text-zinc-400 truncate tabular-nums">
            {show.rating ? (
              <span className="inline-flex items-center gap-1 text-amber-300 font-medium">
                <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                {show.rating.toFixed(1)}
              </span>
            ) : null}
            {show.rating && show.year ? <span aria-hidden="true">·</span> : null}
            {show.year ? <span>{show.year}</span> : null}
            <span aria-hidden="true">·</span>
            <span className="truncate">{show.genres.split('·')[0].trim()}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

function MediaCard({
  item,
  rank,
  landscape,
  inWatchlist,
  onPlay,
  onSelect,
  onToggleWatchlist,
}: {
  item: MediaItem;
  rank?: number;
  landscape: boolean;
  inWatchlist: boolean;
  onPlay: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
}) {
  const [imgError, setImgError] = useState(false);
  const progressPct =
    item.duration > 0 ? Math.min(100, Math.round((item.progress_sec / item.duration) * 100)) : 0;

  const imgSrc = landscape ? item.backdrop_url || item.poster_url : item.poster_url;

  return (
    <article
      className={`group shrink-0 flex ${
        rank
          ? 'items-end gap-1 w-[224px] sm:w-[244px]'
          : landscape
            ? 'flex-col w-[280px] sm:w-[316px]'
            : 'flex-col w-[168px] sm:w-[192px]'
      }`}
    >
      {rank !== undefined && (
        <div
          aria-hidden="true"
          className="text-[84px] leading-none font-extrabold tracking-tighter text-white/14 select-none -mr-2.5 pb-7 font-display tabular-nums"
        >
          {rank}
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col">
        <div
          role="button"
          tabIndex={0}
          onClick={() => onSelect(item)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onSelect(item);
            }
          }}
          className={`relative w-full rounded-2xl overflow-hidden bg-[#0C0D14] border border-white/[0.08] transition-all duration-300 ease-out group-hover:scale-[1.03] group-hover:border-white/20 group-focus-visible:ring-2 group-focus-visible:ring-rose-500 cursor-pointer shadow-xl shadow-black/40 ${
            landscape ? 'aspect-video' : 'aspect-[2/3]'
          }`}
        >
          {!imgError && imgSrc ? (
            <img
              src={imgSrc}
              alt={item.title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-zinc-800 to-[#08090D] flex flex-col items-center justify-center p-4 text-center">
              <Film className="w-7 h-7 text-zinc-500 mb-2" />
              <span className="text-xs font-medium text-zinc-300 line-clamp-2">{item.title}</span>
            </div>
          )}

          {/* Hover Action Overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/15 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-between p-3">
            <button
              type="button"
              aria-label={inWatchlist ? 'Remove from list' : 'Add to list'}
              onClick={(e) => {
                e.stopPropagation();
                onToggleWatchlist(item);
              }}
              className="w-8 h-8 rounded-full kino-glass border border-white/20 text-white hover:border-white/50 flex items-center justify-center transition-all cursor-pointer"
            >
              {inWatchlist ? <Check className="w-3.5 h-3.5 text-rose-400" /> : <Plus className="w-3.5 h-3.5" />}
            </button>

            <button
              type="button"
              aria-label={`Play ${item.title}`}
              onClick={(e) => {
                e.stopPropagation();
                onPlay(item);
              }}
              className="w-9 h-9 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
            </button>
          </div>

          {progressPct > 2 && (
            <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
              <div className="h-full bg-rose-500" style={{ width: `${progressPct}%` }} />
            </div>
          )}
        </div>

        <div className="mt-2.5 px-0.5">
          <h3 className="text-sm font-semibold text-white truncate">{item.title}</h3>
          <p className="mt-0.5 text-xs text-zinc-400 truncate tabular-nums">
            {item.media_type === 'episode' && item.series_name
              ? `${item.series_name} · S${item.season_number || 1}E${item.episode_number || 1}`
              : `${item.year || 'Feature'} · ${item.genres.split('·')[0].trim()}`}
          </p>
        </div>
      </div>
    </article>
  );
}
