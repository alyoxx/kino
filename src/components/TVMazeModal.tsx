import { useEffect, useMemo, useState } from 'react';
import { X, Star, Play, Tv, ExternalLink, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import type { MediaItem, TVMazeDiscoverItem, TVMazeShowDetails } from '../types';
import { kinoApi } from '../lib/api';

interface TVMazeModalProps {
  show: TVMazeDiscoverItem;
  libraryMedia: MediaItem[];
  isAdmin: boolean;
  onClose: () => void;
  onPlayLibraryItem: (item: MediaItem) => void;
  onMatchToLibrary: (show: TVMazeDiscoverItem) => void;
}

export function TVMazeModal({
  show,
  libraryMedia,
  isAdmin,
  onClose,
  onPlayLibraryItem,
  onMatchToLibrary,
}: TVMazeModalProps) {
  const [details, setDetails] = useState<TVMazeShowDetails | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);

  useEffect(() => {
    let active = true;
    setLoading(true);
    kinoApi
      .discoverTVMazeShow(show.tvmaze_id)
      .then((res) => {
        if (!active) return;
        setDetails(res);
        if (res.episodes.length > 0) {
          setSelectedSeason(res.episodes[0].season);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [show.tvmaze_id]);

  const localMatch = useMemo(() => {
    const q = show.title.trim().toLowerCase();
    return libraryMedia.find(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        (m.series_name || '').toLowerCase().includes(q),
    );
  }, [libraryMedia, show.title]);

  const seasons = useMemo(() => {
    if (!details) return [];
    const set = new Set<number>();
    for (const ep of details.episodes) set.add(ep.season);
    return Array.from(set).sort((a, b) => a - b);
  }, [details]);

  const seasonEpisodes = useMemo(() => {
    if (!details) return [];
    return details.episodes.filter((ep) => ep.season === selectedSeason);
  }, [details, selectedSeason]);

  const activeShow = details?.show || show;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 md:p-8"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.97, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-4xl max-h-[90vh] flex flex-col rounded-3xl overflow-hidden bg-[#0A0B11] border border-white/12 shadow-2xl"
      >
        {/* Backdrop Banner */}
        <div className="relative h-60 sm:h-72 w-full shrink-0 overflow-hidden bg-zinc-900">
          {activeShow.backdrop_url && (
            <img
              src={activeShow.backdrop_url}
              alt={activeShow.title}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover object-center opacity-75"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0A0B11] via-[#0A0B11]/60 to-black/30" />

          <button
            type="button"
            aria-label="Close series details"
            onClick={onClose}
            className="absolute top-4 right-4 w-9 h-9 rounded-full bg-black/55 hover:bg-black/80 border border-white/15 flex items-center justify-center text-white transition-all cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="absolute bottom-5 left-6 right-6 flex items-end gap-5">
            {activeShow.poster_url && (
              <img
                src={activeShow.poster_url}
                alt={activeShow.title}
                referrerPolicy="no-referrer"
                className="hidden sm:block w-24 aspect-[2/3] rounded-2xl object-cover border border-white/15 shadow-2xl shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-zinc-300 mb-1.5">
                <span className="inline-flex items-center gap-1 text-rose-400 font-semibold">
                  <Tv className="w-3.5 h-3.5" />
                  {activeShow.network}
                </span>
                {activeShow.year ? <span>· {activeShow.year}</span> : null}
                <span>· {activeShow.status}</span>
                <span>· {activeShow.runtime} min</span>
                {activeShow.rating ? (
                  <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                    · <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" /> {activeShow.rating}
                  </span>
                ) : null}
              </div>
              <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white truncate">
                {activeShow.title}
              </h2>
              <div className="mt-1 text-xs text-zinc-400">{activeShow.genres}</div>
            </div>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-6 md:p-8 space-y-6">
          <p className="text-sm text-zinc-300 leading-relaxed">{activeShow.overview}</p>

          <div className="flex flex-wrap items-center gap-2.5">
            {localMatch ? (
              <button
                type="button"
                onClick={() => onPlayLibraryItem(localMatch)}
                className="inline-flex items-center gap-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs px-6 py-2.5 transition-all cursor-pointer shadow-lg shadow-rose-950/40"
              >
                <Play className="w-3.5 h-3.5 fill-white" />
                <span>Play from Library</span>
              </button>
            ) : libraryMedia[0] ? (
              <button
                type="button"
                onClick={() => onPlayLibraryItem(libraryMedia[0])}
                className="inline-flex items-center gap-2 rounded-full bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs px-5 py-2.5 transition-all cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-zinc-950" />
                <span>Launch Video.js Preview</span>
              </button>
            ) : null}

            {isAdmin && (
              <button
                type="button"
                onClick={() => onMatchToLibrary(activeShow)}
                className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/12 text-zinc-200 font-medium text-xs px-4 py-2.5 transition-all cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-rose-400" />
                <span>Sync Metadata to Library</span>
              </button>
            )}

            {activeShow.official_site && (
              <a
                href={activeShow.official_site}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-300 text-xs font-medium px-4 py-2.5 transition-all"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>TVmaze Page</span>
              </a>
            )}
          </div>

          {/* Cast */}
          {details && details.cast.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Featured Cast
              </h3>
              <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
                {details.cast.map((c) => (
                  <div
                    key={`${c.id}-${c.name}`}
                    className="w-24 shrink-0 text-center space-y-1.5"
                  >
                    {c.image ? (
                      <img
                        src={c.image}
                        alt={c.name}
                        referrerPolicy="no-referrer"
                        className="w-16 h-16 mx-auto rounded-full object-cover border border-white/10"
                      />
                    ) : (
                      <div className="w-16 h-16 mx-auto rounded-full bg-white/5 border border-white/10" />
                    )}
                    <div className="text-xs font-medium text-white truncate">{c.name}</div>
                    <div className="text-[11px] text-zinc-500 truncate">{c.character}</div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Episodes Guide */}
          <div className="space-y-3 pt-2 border-t border-white/10">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-white">Episodes Guide</h3>
              {seasons.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                  {seasons.map((sNum) => (
                    <button
                      key={sNum}
                      type="button"
                      onClick={() => setSelectedSeason(sNum)}
                      className={`px-3.5 py-1 rounded-full text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                        selectedSeason === sNum
                          ? 'bg-rose-600 text-white'
                          : 'bg-white/[0.05] text-zinc-300 hover:bg-white/[0.1]'
                      }`}
                    >
                      S{String(sNum).padStart(2, '0')}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {loading ? (
              <div className="py-8 text-center text-xs text-zinc-500">
                Loading seasons & episodes from TVmaze...
              </div>
            ) : seasonEpisodes.length === 0 ? (
              <div className="py-6 text-xs text-zinc-500">No episode details available yet.</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {seasonEpisodes.slice(0, 12).map((ep) => (
                  <div
                    key={ep.id}
                    className="rounded-2xl bg-white/[0.03] border border-white/[0.07] p-3 flex items-start gap-3"
                  >
                    {ep.image ? (
                      <img
                        src={ep.image}
                        alt={ep.name}
                        referrerPolicy="no-referrer"
                        className="w-24 aspect-video rounded-xl object-cover bg-zinc-900 shrink-0"
                      />
                    ) : (
                      <div className="w-24 aspect-video rounded-xl bg-white/[0.05] shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-mono text-rose-400">
                        E{String(ep.number || 0).padStart(2, '0')} · {ep.airdate || 'TBA'}
                      </div>
                      <div className="text-xs font-semibold text-white truncate mt-0.5">
                        {ep.name}
                      </div>
                      {ep.summary && (
                        <p className="text-[11px] text-zinc-400 mt-1 line-clamp-2">{ep.summary}</p>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}
