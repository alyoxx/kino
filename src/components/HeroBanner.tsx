import { useState } from 'react';
import { Play, Info, Plus, Check, Star } from 'lucide-react';
import { motion } from 'motion/react';
import type { MediaItem, TVMazeDiscoverItem } from '../types';
import { copy, type Lang } from '../lib/i18n';

interface HeroBannerProps {
  libraryItems: MediaItem[];
  tvmazeHighlights: TVMazeDiscoverItem[];
  watchlistIds: string[];
  lang: Lang;
  onPlayLibrary: (item: MediaItem) => void;
  onDetailsLibrary: (item: MediaItem) => void;
  onSelectTVMaze: (show: TVMazeDiscoverItem) => void;
  onToggleWatchlist: (item: MediaItem) => void;
}

type HeroSlide =
  | { kind: 'tvmaze'; show: TVMazeDiscoverItem }
  | { kind: 'library'; item: MediaItem };

export function HeroBanner({
  libraryItems,
  tvmazeHighlights,
  watchlistIds,
  lang,
  onPlayLibrary,
  onDetailsLibrary,
  onSelectTVMaze,
  onToggleWatchlist,
}: HeroBannerProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [imgError, setImgError] = useState(false);

  const slides: HeroSlide[] = [
    ...tvmazeHighlights.slice(0, 3).map((show): HeroSlide => ({ kind: 'tvmaze', show })),
    ...libraryItems.slice(0, 2).map((item): HeroSlide => ({ kind: 'library', item })),
  ];

  const current = slides[activeIdx] || slides[0];
  if (!current) return null;

  const t = copy[lang];
  const isTV = current.kind === 'tvmaze';
  const title = isTV ? current.show.title : current.item.title;
  const backdrop = isTV
    ? current.show.backdrop_url || current.show.poster_url
    : current.item.backdrop_url;
  const overview = isTV ? current.show.overview : current.item.overview;
  const genres = isTV ? current.show.genres : current.item.genres;
  const year = isTV ? current.show.year : current.item.year;

  const matchingLocal = isTV
    ? libraryItems.find(
        (m) =>
          m.title.toLowerCase().includes(current.show.title.toLowerCase()) ||
          (m.series_name || '').toLowerCase().includes(current.show.title.toLowerCase()),
      )
    : current.item;

  const inList = !isTV ? watchlistIds.includes(current.item.id) : false;
  const hasProgress = !isTV && current.item.progress_sec > 2 && !current.item.completed;

  return (
    <section className="relative w-full h-[78vh] min-h-[540px] max-h-[820px] overflow-hidden bg-[#050507]">
      {!imgError && backdrop ? (
        <img
          key={isTV ? current.show.id : current.item.id}
          src={backdrop}
          alt={title}
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500"
        />
      ) : (
        <div className="absolute inset-0 bg-gradient-to-br from-rose-950/35 via-[#0b0d14] to-[#050507]" />
      )}

      {/* Cinematic contrast scrims & soft rose glow */}
      <div className="absolute inset-0 bg-gradient-to-t from-[#050507] via-[#050507]/55 to-black/30" />
      <div className="absolute inset-0 bg-gradient-to-r from-[#050507] via-[#050507]/60 to-transparent" />
      <div className="pointer-events-none absolute -bottom-24 left-12 w-[520px] h-[260px] bg-rose-600/12 blur-[120px]" />

      <div className="relative z-10 h-full max-w-[1440px] mx-auto px-6 md:px-12 flex flex-col justify-end pb-12 md:pb-16">
        <motion.div
          key={isTV ? current.show.id : current.item.id}
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
          className="max-w-2xl"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300 mb-3 tabular-nums">
            <span className="text-rose-400 font-semibold">
              {isTV ? `${current.show.network} · TVmaze Top` : 'Kino Direct Play'}
            </span>
            {isTV && current.show.rating ? (
              <>
                <span aria-hidden="true" className="text-zinc-500">·</span>
                <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {current.show.rating.toFixed(1)}
                </span>
              </>
            ) : null}
            {year ? (
              <>
                <span aria-hidden="true" className="text-zinc-500">·</span>
                <span>{year}</span>
              </>
            ) : null}
            <span aria-hidden="true" className="text-zinc-500">·</span>
            <span>{genres}</span>
          </div>

          <h1 className="text-4xl sm:text-5xl md:text-6xl font-extrabold tracking-tight text-white [text-wrap:balance] leading-[1.06]">
            {title}
          </h1>

          <p className="mt-3.5 text-sm md:text-base text-zinc-300/95 leading-relaxed max-w-xl line-clamp-3">
            {overview}
          </p>

          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            {isTV ? (
              <>
                <button
                  type="button"
                  onClick={() => onSelectTVMaze(current.show)}
                  className="inline-flex items-center gap-2 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs sm:text-sm px-6 py-3 transition-all active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer shadow-lg"
                >
                  <Info className="w-4 h-4" />
                  <span>{t.details}</span>
                </button>
                {(matchingLocal || libraryItems[0]) && (
                  <button
                    type="button"
                    onClick={() => onPlayLibrary(matchingLocal || libraryItems[0])}
                    className="inline-flex items-center gap-2 rounded-full kino-glass border border-white/15 hover:border-white/35 text-white font-medium text-xs sm:text-sm px-5 py-3 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>{matchingLocal ? t.play : 'Video.js v10'}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onPlayLibrary(current.item)}
                  className="inline-flex items-center gap-2 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs sm:text-sm px-6 py-3 transition-all active:scale-[0.98] whitespace-nowrap shrink-0 cursor-pointer shadow-lg"
                >
                  <Play className="w-4 h-4 fill-zinc-950" />
                  <span>{hasProgress ? t.resume : t.play}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleWatchlist(current.item)}
                  className={`inline-flex items-center gap-2 rounded-full kino-glass border px-5 py-3 text-xs sm:text-sm font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    inList
                      ? 'border-rose-500/60 text-rose-200 bg-rose-500/15'
                      : 'border-white/15 hover:border-white/35 text-white'
                  }`}
                >
                  {inList ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                  <span>{inList ? t.inList : t.addToList}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onDetailsLibrary(current.item)}
                  className="inline-flex items-center gap-2 rounded-full kino-glass border border-white/15 hover:border-white/35 text-white font-medium text-xs sm:text-sm px-5 py-3 transition-all whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Info className="w-4 h-4 text-zinc-300" />
                  <span>{t.details}</span>
                </button>
              </>
            )}
          </div>
        </motion.div>

        {slides.length > 1 && (
          <div className="mt-7 flex items-center gap-2">
            {slides.map((s, idx) => (
              <button
                key={s.kind === 'tvmaze' ? s.show.id : s.item.id}
                type="button"
                aria-label={`Highlight ${idx + 1}`}
                onClick={() => {
                  setImgError(false);
                  setActiveIdx(idx);
                }}
                className={`h-1 rounded-full transition-all cursor-pointer ${
                  idx === activeIdx ? 'w-9 bg-rose-500' : 'w-3.5 bg-white/25 hover:bg-white/45'
                }`}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
