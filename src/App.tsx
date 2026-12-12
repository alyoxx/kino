/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { LogOut, Search, UserPlus } from 'lucide-react';
import type { MediaItem, TVMazeDiscoverItem, TVMazeHomeFeed, UserProfile } from './types';
import { kinoApi } from './lib/api';
import { copy, type Lang } from './lib/i18n';
import { AuthModal } from './components/AuthGate';
import { HeroBanner } from './components/HeroBanner';
import { PosterCarousel, TVMazeCarousel } from './components/PosterCarousel';
import { MediaModal } from './components/MediaModal';
import { TVMazeModal } from './components/TVMazeModal';
import { MetadataMatchModal } from './components/MetadataMatchModal';
import { VideoPlayer } from './components/VideoPlayer';
import { ServerControlView } from './components/ServerControlView';

type NavTab = 'discover' | 'movies' | 'shows' | 'mylist' | 'control';

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authInfo, setAuthInfo] = useState<{
    loaded: boolean;
    needsSetup: boolean;
    profiles: UserProfile[];
  }>({ loaded: false, needsSetup: false, profiles: [] });

  const [authModalMode, setAuthModalMode] = useState<'signin' | 'register' | 'setup' | null>(null);
  const [pendingPlayItem, setPendingPlayItem] = useState<MediaItem | null>(null);

  const [lang, setLang] = useState<Lang>('en');
  const [activeTab, setActiveTab] = useState<NavTab>('discover');
  const [genreFilter, setGenreFilter] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [media, setMedia] = useState<MediaItem[]>([]);
  const [tvmazeFeed, setTvmazeFeed] = useState<TVMazeHomeFeed | null>(null);
  const [watchlistIds, setWatchlistIds] = useState<string[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(true);

  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const [selectedTVShow, setSelectedTVShow] = useState<TVMazeDiscoverItem | null>(null);
  const [matchingItem, setMatchingItem] = useState<MediaItem | null>(null);
  const [playingItem, setPlayingItem] = useState<MediaItem | null>(null);

  const t = copy[lang];

  const loadAuthStatus = useCallback(async () => {
    try {
      const res = await kinoApi.authStatus();
      setAuthInfo({
        loaded: true,
        needsSetup: res.needs_setup,
        profiles: res.profiles || [],
      });
    } catch {
      setAuthInfo({ loaded: true, needsSetup: true, profiles: [] });
    }
  }, []);

  const loadTVMaze = useCallback(async () => {
    try {
      const feed = await kinoApi.discoverTVMaze();
      setTvmazeFeed(feed);
    } catch {
      // ignore
    }
  }, []);

  const loadMedia = useCallback(async (authToken: string | null) => {
    setLoadingMedia(true);
    try {
      if (authToken) {
        const [items, wl] = await Promise.all([
          kinoApi.listMedia(authToken),
          kinoApi.listWatchlist(authToken),
        ]);
        setMedia(items);
        setWatchlistIds(wl);
      } else {
        const items = await kinoApi.publicCatalog();
        setMedia(items);
        setWatchlistIds([]);
      }
    } catch {
      // ignore
    } finally {
      setLoadingMedia(false);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
    loadMedia(null);
    loadTVMaze();
  }, [loadAuthStatus, loadMedia, loadTVMaze]);

  useEffect(() => {
    if (token) {
      loadMedia(token);
    }
  }, [token, loadMedia]);

  const handleAuthenticated = (newToken: string, newUser: UserProfile) => {
    setToken(newToken);
    setUser(newUser);
    setAuthModalMode(null);
    loadAuthStatus();
    if (pendingPlayItem) {
      setPlayingItem(pendingPlayItem);
      setPendingPlayItem(null);
    }
  };

  const handleSignOut = () => {
    setToken(null);
    setUser(null);
    setPlayingItem(null);
    setSelectedItem(null);
    if (activeTab === 'control' || activeTab === 'mylist') {
      setActiveTab('discover');
    }
    loadAuthStatus();
    loadMedia(null);
  };

  const handlePlayRequest = (item: MediaItem) => {
    if (!token) {
      setPendingPlayItem(item);
      setAuthModalMode(authInfo.needsSetup ? 'setup' : 'register');
      return;
    }
    setPlayingItem(item);
  };

  const handleToggleWatchlist = async (item: MediaItem) => {
    if (!token) {
      setAuthModalMode('register');
      return;
    }
    try {
      const res = await kinoApi.toggleWatchlist(token, item.id);
      setWatchlistIds((prev) =>
        res.in_watchlist ? [...prev, item.id] : prev.filter((id) => id !== item.id),
      );
    } catch {
      // ignore
    }
  };

  const handleMatchTVMazeToLibrary = async (show: TVMazeDiscoverItem) => {
    if (!token || user?.role !== 'admin' || media.length === 0) return;
    try {
      const target = media.find((m) => m.media_type === 'episode') || media[0];
      const updated = await kinoApi.applyMetadata(token, {
        media_id: target.id,
        title: show.title,
        overview: show.overview,
        poster_url: show.poster_url,
        backdrop_url: show.backdrop_url || show.poster_url,
        genres: show.genres,
        year: show.year,
      });
      setMedia((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setSelectedTVShow(null);
    } catch {
      // ignore
    }
  };

  const genres = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const m of media) {
      for (const g of m.genres.split('·')) {
        const trimmed = g.trim();
        if (trimmed) set.add(trimmed);
      }
    }
    for (const s of [...(tvmazeFeed?.top_trending || []), ...(tvmazeFeed?.recent || [])]) {
      for (const g of s.genres.split('·')) {
        const trimmed = g.trim();
        if (trimmed) set.add(trimmed);
      }
    }
    return Array.from(set).slice(0, 8);
  }, [media, tvmazeFeed]);

  const matchQueryAndGenre = useCallback(
    (title: string, g: string, extra?: string) => {
      if (genreFilter !== 'All' && !g.toLowerCase().includes(genreFilter.toLowerCase())) {
        return false;
      }
      const q = searchQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        title.toLowerCase().includes(q) ||
        g.toLowerCase().includes(q) ||
        (extra || '').toLowerCase().includes(q)
      );
    },
    [genreFilter, searchQuery],
  );

  const filteredMedia = useMemo(() => {
    return media.filter((m) => {
      if (activeTab === 'movies' && m.media_type !== 'movie') return false;
      if (activeTab === 'shows' && m.media_type !== 'episode') return false;
      if (activeTab === 'mylist' && !watchlistIds.includes(m.id)) return false;
      return matchQueryAndGenre(m.title, m.genres, m.series_name);
    });
  }, [media, activeTab, watchlistIds, matchQueryAndGenre]);

  const tvTopTrending = useMemo(
    () =>
      (tvmazeFeed?.top_trending || []).filter((s) =>
        matchQueryAndGenre(s.title, s.genres, s.network),
      ),
    [tvmazeFeed, matchQueryAndGenre],
  );
  const tvRecent = useMemo(
    () =>
      (tvmazeFeed?.recent || []).filter((s) =>
        matchQueryAndGenre(s.title, s.genres, s.network),
      ),
    [tvmazeFeed, matchQueryAndGenre],
  );
  const tvTopRated = useMemo(
    () =>
      (tvmazeFeed?.top_rated || []).filter((s) =>
        matchQueryAndGenre(s.title, s.genres, s.network),
      ),
    [tvmazeFeed, matchQueryAndGenre],
  );

  const continueWatching = useMemo(
    () => filteredMedia.filter((m) => m.progress_sec > 2 && !m.completed),
    [filteredMedia],
  );
  const movies = useMemo(
    () => filteredMedia.filter((m) => m.media_type === 'movie'),
    [filteredMedia],
  );
  const shows = useMemo(
    () => filteredMedia.filter((m) => m.media_type === 'episode'),
    [filteredMedia],
  );

  const navItems: { id: NavTab; label: string }[] = [
    { id: 'discover', label: t.home },
    { id: 'shows', label: t.shows },
    { id: 'movies', label: t.movies },
    { id: 'mylist', label: t.myList },
    ...(user ? [{ id: 'control' as NavTab, label: t.control }] : []),
  ];

  const showTVRails = activeTab === 'discover' || activeTab === 'shows';
  const hasAnything =
    filteredMedia.length > 0 ||
    (showTVRails && (tvTopTrending.length > 0 || tvRecent.length > 0 || tvTopRated.length > 0));

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-h-screen bg-[#050507] text-[#FAFAFC] flex flex-col">
      {/* Slim, Soft Frosted 3-Zone Top Bar */}
      <header className="fixed top-0 inset-x-0 z-40 kino-topbar border-b border-white/[0.06]">
        <div className="max-w-[1440px] mx-auto px-5 md:px-10 h-13 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setActiveTab('discover')}
            className="text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kino
          </button>

          <nav className="hidden md:flex items-center gap-1.5 text-xs font-medium">
            {navItems.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    active
                      ? 'bg-white/12 text-white font-semibold'
                      : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {user ? (
            <button
              type="button"
              onClick={handleSignOut}
              title="Sign out"
              className="inline-flex items-center gap-2 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] px-3 py-1 text-xs font-medium text-white transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span
                className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-white"
                style={{ backgroundColor: user.avatar_color || '#E11D48' }}
              >
                {user.display_name.slice(0, 1).toUpperCase()}
              </span>
              <span>{user.display_name}</span>
              <LogOut className="w-3 h-3 text-zinc-400" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthModalMode(authInfo.needsSetup ? 'setup' : 'register')}
              className="inline-flex items-center gap-1.5 rounded-full bg-rose-600/90 hover:bg-rose-500 text-white font-semibold text-xs px-4 py-1.5 transition-all whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>{t.signInJoin}</span>
            </button>
          )}
        </div>
      </header>

      {/* Slim Mobile Strip */}
      <div className="md:hidden pt-13 border-b border-white/[0.06] bg-[#08090E] px-4 py-1.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
        {navItems.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`text-xs font-medium px-3 py-1 rounded-full whitespace-nowrap shrink-0 transition-colors ${
              activeTab === tab.id ? 'bg-white/12 text-white' : 'text-zinc-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Content */}
      {activeTab === 'control' && token && user ? (
        <div className="flex-1">
          <ServerControlView
            token={token}
            currentUser={user}
            media={media}
            onDataChanged={() => loadMedia(token)}
          />
        </div>
      ) : (
        <main className="flex-1 pb-12">
          {activeTab === 'discover' && !searchQuery && genreFilter === 'All' && (media.length > 0 || tvTopTrending.length > 0) ? (
            <HeroBanner
              libraryItems={media}
              tvmazeHighlights={[...tvTopTrending, ...tvRecent]}
              watchlistIds={watchlistIds}
              lang={lang}
              onPlayLibrary={handlePlayRequest}
              onDetailsLibrary={(item) => setSelectedItem(item)}
              onSelectTVMaze={(show) => setSelectedTVShow(show)}
              onToggleWatchlist={handleToggleWatchlist}
            />
          ) : (
            <div className="h-20" />
          )}

          {/* Soft Filter & Search Bar */}
          <div className="max-w-[1440px] mx-auto px-6 md:px-12 pt-5 pb-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
              {genres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setGenreFilter(g)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                    genreFilter === g
                      ? 'bg-white text-zinc-950 font-semibold shadow-sm'
                      : 'bg-white/[0.04] text-zinc-300 hover:bg-white/[0.09] border border-white/[0.05]'
                  }`}
                >
                  {g === 'All' ? t.allGenres : g}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3.5 top-2.5" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t.searchPlaceholder}
                  className="w-full rounded-full bg-white/[0.05] border border-white/[0.08] pl-9 pr-4 py-1.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500/70 transition-colors"
                />
              </div>
              <button
                type="button"
                onClick={() => setLang((prev) => (prev === 'en' ? 'ar' : 'en'))}
                className="px-3.5 py-1.5 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-xs font-medium text-zinc-200 whitespace-nowrap shrink-0 cursor-pointer transition-all"
              >
                {lang === 'en' ? 'العربية' : 'English'}
              </button>
            </div>
          </div>

          {!hasAnything && !loadingMedia ? (
            <div className="max-w-[1440px] mx-auto px-6 md:px-12 py-20 text-center">
              <p className="text-sm text-zinc-400 mb-4">
                {activeTab === 'mylist'
                  ? 'Your personal watchlist is empty. Save items from your library to see them here.'
                  : activeTab === 'movies' && media.length === 0
                    ? 'No local movie folders mounted yet. Add a media directory in Control → Libraries to stream via Video.js v10.'
                    : 'No titles match your current filter.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setGenreFilter('All');
                  setSearchQuery('');
                  if (activeTab === 'movies' && user?.role === 'admin') {
                    setActiveTab('control');
                  } else {
                    setActiveTab('discover');
                  }
                }}
                className="rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs px-5 py-2.5 cursor-pointer transition-colors"
              >
                {activeTab === 'movies' && user?.role === 'admin'
                  ? 'Mount Library Folder'
                  : 'Explore Series'}
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {continueWatching.length > 0 && (
                <PosterCarousel
                  title={t.continueWatching}
                  items={continueWatching}
                  watchlistIds={watchlistIds}
                  variant="landscape"
                  onPlay={handlePlayRequest}
                  onSelect={(item) => setSelectedItem(item)}
                  onToggleWatchlist={handleToggleWatchlist}
                />
              )}

              {showTVRails && tvTopTrending.length > 0 && (
                <TVMazeCarousel
                  title={t.topTrendingTV}
                  items={tvTopTrending}
                  variant="ranked"
                  onSelect={(show) => setSelectedTVShow(show)}
                />
              )}

              {showTVRails && tvRecent.length > 0 && (
                <TVMazeCarousel
                  title={t.recentTV}
                  items={tvRecent}
                  onSelect={(show) => setSelectedTVShow(show)}
                />
              )}

              {showTVRails && tvTopRated.length > 0 && (
                <TVMazeCarousel
                  title={t.topRatedTV}
                  items={tvTopRated}
                  onSelect={(show) => setSelectedTVShow(show)}
                />
              )}

              {filteredMedia.length > 0 && (
                <PosterCarousel
                  title={
                    activeTab === 'movies'
                      ? t.allMovies
                      : activeTab === 'shows'
                        ? t.allShows
                        : t.serverLibrary
                  }
                  items={filteredMedia}
                  watchlistIds={watchlistIds}
                  onPlay={handlePlayRequest}
                  onSelect={(item) => setSelectedItem(item)}
                  onToggleWatchlist={handleToggleWatchlist}
                />
              )}

              {activeTab === 'discover' && movies.length > 0 && shows.length > 0 && (
                <PosterCarousel
                  title={t.allMovies}
                  items={movies}
                  watchlistIds={watchlistIds}
                  onPlay={handlePlayRequest}
                  onSelect={(item) => setSelectedItem(item)}
                  onToggleWatchlist={handleToggleWatchlist}
                />
              )}
            </div>
          )}
        </main>
      )}

      {/* Minimalist Footer with GitHub Link */}
      <footer className="border-t border-white/[0.06] py-6 px-6 md:px-12">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
          <span>Kino Media Server · Direct Play & Video.js v10</span>
          <a
            href="https://github.com/alyoxx/kino"
            target="_blank"
            rel="noopener noreferrer"
            className="text-zinc-400 hover:text-white transition-colors"
          >
            github.com/alyoxx/kino
          </a>
        </div>
      </footer>

      {selectedItem && !playingItem && (
        <MediaModal
          item={selectedItem}
          inWatchlist={watchlistIds.includes(selectedItem.id)}
          isAdmin={user?.role === 'admin'}
          onClose={() => setSelectedItem(null)}
          onPlay={(item) => {
            setSelectedItem(null);
            handlePlayRequest(item);
          }}
          onToggleWatchlist={handleToggleWatchlist}
          onMatchMetadata={(item) => {
            setSelectedItem(null);
            setMatchingItem(item);
          }}
        />
      )}

      {selectedTVShow && !playingItem && (
        <TVMazeModal
          show={selectedTVShow}
          libraryMedia={media}
          isAdmin={user?.role === 'admin'}
          onClose={() => setSelectedTVShow(null)}
          onPlayLibraryItem={(item) => {
            setSelectedTVShow(null);
            handlePlayRequest(item);
          }}
          onMatchToLibrary={handleMatchTVMazeToLibrary}
        />
      )}

      {matchingItem && token && (
        <MetadataMatchModal
          item={matchingItem}
          token={token}
          onClose={() => setMatchingItem(null)}
          onApplied={(updated) => {
            setMedia((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
          }}
        />
      )}

      {playingItem && token && (
        <VideoPlayer
          item={playingItem}
          token={token}
          onClose={() => {
            setPlayingItem(null);
            loadMedia(token);
          }}
        />
      )}

      {authModalMode && (
        <AuthModal
          needsSetup={authInfo.needsSetup}
          profiles={authInfo.profiles}
          initialMode={authModalMode}
          onClose={() => {
            setAuthModalMode(null);
            setPendingPlayItem(null);
          }}
          onAuthenticated={handleAuthenticated}
        />
      )}
    </div>
  );
}
