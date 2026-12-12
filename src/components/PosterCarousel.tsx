import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Play, Film } from 'lucide-react';
import type { MediaItem } from '../types';

interface PosterCarouselProps {
  title: string;
  items: MediaItem[];
  onPlay: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  showProgress?: boolean;
}

export function PosterCarousel({
  title,
  items,
  onPlay,
  onSelect,
  showProgress = false,
}: PosterCarouselProps) {
  const railRef = useRef<HTMLDivElement>(null);

  if (items.length === 0) return null;

  const scrollRail = (dir: 'left' | 'right') => {
    const el = railRef.current;
    if (!el) return;
    const offset = Math.round(el.clientWidth * 0.75);
    el.scrollBy({ left: dir === 'left' ? -offset : offset, behavior: 'smooth' });
  };

  return (
    <section className="max-w-[1440px] mx-auto px-6 md:px-12 py-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xl font-semibold tracking-tight text-white">{title}</h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label={`Scroll ${title} left`}
            onClick={() => scrollRail('left')}
            className="w-9 h-9 rounded-lg bg-white/[0.04] hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300 transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={`Scroll ${title} right`}
            onClick={() => scrollRail('right')}
            className="w-9 h-9 rounded-lg bg-white/[0.04] hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300 transition-colors cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div
        ref={railRef}
        className="flex gap-5 overflow-x-auto no-scrollbar scroll-smooth pb-2"
      >
        {items.map((item) => (
          <PosterCard
            key={item.id}
            item={item}
            onPlay={onPlay}
            onSelect={onSelect}
            showProgress={showProgress}
          />
        ))}
      </div>
    </section>
  );
}

function PosterCard({
  item,
  onPlay,
  onSelect,
  showProgress,
}: {
  item: MediaItem;
  onPlay: (item: MediaItem) => void;
  onSelect: (item: MediaItem) => void;
  showProgress: boolean;
}) {
  const [imgError, setImgError] = useState(false);
  const progressPct =
    item.duration > 0 ? Math.min(100, Math.round((item.progress_sec / item.duration) * 100)) : 0;

  return (
    <article className="group w-[176px] sm:w-[200px] shrink-0 flex flex-col">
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
        className="relative aspect-[3/4] w-full rounded-xl overflow-hidden bg-zinc-900 border border-white/10 transition-transform duration-200 ease-out group-hover:scale-[1.03] group-focus-visible:ring-2 group-focus-visible:ring-amber-400 cursor-pointer"
      >
        {!imgError && item.poster_url ? (
          <img
            src={item.poster_url}
            alt={item.title}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full bg-gradient-to-br from-zinc-800 to-zinc-950 flex flex-col items-center justify-center p-4 text-center">
            <Film className="w-8 h-8 text-zinc-500 mb-2" />
            <span className="text-xs font-medium text-zinc-300 line-clamp-2">{item.title}</span>
          </div>
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 flex items-end justify-end p-3">
          <button
            type="button"
            aria-label={`Play ${item.title}`}
            onClick={(e) => {
              e.stopPropagation();
              onPlay(item);
            }}
            className="w-10 h-10 rounded-full bg-amber-400 hover:bg-amber-300 text-zinc-950 flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer"
          >
            <Play className="w-4 h-4 fill-zinc-950 ml-0.5" />
          </button>
        </div>

        {(showProgress || progressPct > 2) && progressPct > 0 && (
          <div className="absolute bottom-0 inset-x-0 h-1 bg-white/20">
            <div
              className="h-full bg-amber-400"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        )}
      </div>

      <div className="mt-2.5 px-0.5">
        <h3 className="text-sm font-medium text-white truncate">{item.title}</h3>
        <p className="mt-0.5 text-xs text-zinc-400 truncate tabular-nums">
          {item.media_type === 'episode' && item.series_name
            ? `${item.series_name} · S${item.season_number || 1}E${item.episode_number || 1}`
            : `${item.year || 'Feature'} · ${item.container.toUpperCase()}`}
        </p>
      </div>
    </article>
  );
}
