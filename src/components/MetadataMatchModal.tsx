import { useState } from 'react';
import { Search, X, Check, Star, Film } from 'lucide-react';
import type { MediaItem, MetadataSearchResult } from '../types';
import { kinoApi } from '../lib/api';

interface MetadataMatchModalProps {
  item: MediaItem;
  token: string;
  onClose: () => void;
  onApplied: (updated: MediaItem) => void;
}

export function MetadataMatchModal({
  item,
  token,
  onClose,
  onApplied,
}: MetadataMatchModalProps) {
  const [query, setQuery] = useState(item.series_name || item.title);
  const [results, setResults] = useState<MetadataSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) return;
    setSearching(true);
    setError(null);
    try {
      const list = await kinoApi.searchMetadata(token, query.trim(), item.media_type);
      setResults(list);
      if (list.length === 0) {
        setError('No results matched across enabled providers. Try a broader title.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Metadata lookup failed');
    } finally {
      setSearching(false);
    }
  };

  const handleApply = async (match: MetadataSearchResult) => {
    setApplyingId(`${match.provider}-${match.external_id}`);
    try {
      const updated = await kinoApi.applyMetadata(token, {
        media_id: item.id,
        title: match.title,
        overview: match.overview,
        poster_url: match.poster_url,
        backdrop_url: match.backdrop_url || match.poster_url,
        genres: match.genres,
        year: match.year,
      });
      onApplied(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to apply metadata');
    } finally {
      setApplyingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4 md:p-8"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl max-h-[85vh] flex flex-col rounded-2xl bg-[#0D0E14] border border-white/15 shadow-2xl overflow-hidden"
      >
        <div className="px-6 py-5 border-b border-white/10 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-white">Identify & Enrich Metadata</h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Queries TMDB (if configured) and keyless providers: Cinemeta, TVmaze, Apple iTunes, Jikan, Wikipedia, Internet Archive.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/15 flex items-center justify-center text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSearch} className="p-6 border-b border-white/10 flex gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search movie or series title..."
              className="w-full rounded-xl bg-white/[0.06] border border-white/10 pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
            />
          </div>
          <button
            type="submit"
            disabled={searching}
            className="rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm px-5 py-2.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {searching ? 'Searching...' : 'Search Providers'}
          </button>
        </form>

        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          {results.map((r) => {
            const key = `${r.provider}-${r.external_id}`;
            return (
              <div
                key={key}
                className="rounded-xl bg-white/[0.03] border border-white/10 p-4 flex items-start gap-4 hover:border-white/25 transition-colors"
              >
                <div className="w-16 h-24 rounded-lg overflow-hidden bg-zinc-900 shrink-0 flex items-center justify-center">
                  {r.poster_url ? (
                    <img
                      src={r.poster_url}
                      alt={r.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Film className="w-5 h-5 text-zinc-600" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400">
                    <span className="font-semibold text-rose-400">{r.provider}</span>
                    {r.year ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{r.year}</span>
                      </>
                    ) : null}
                    {r.rating ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-zinc-200 tabular-nums">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {r.rating}
                        </span>
                      </>
                    ) : null}
                    {r.genres ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{r.genres}</span>
                      </>
                    ) : null}
                  </div>
                  <h3 className="text-sm font-semibold text-white mt-1">{r.title}</h3>
                  <p className="text-xs text-zinc-400 mt-1 line-clamp-2 leading-relaxed">
                    {r.overview || 'No synopsis provided.'}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={applyingId === key}
                  onClick={() => handleApply(r)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs px-3.5 py-2 transition-colors cursor-pointer shrink-0"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{applyingId === key ? 'Applying...' : 'Apply'}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
