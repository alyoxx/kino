/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useState } from 'react';
import { LogOut, Search } from 'lucide-react';
import type { MediaItem, UserProfile } from './types';
import { kinoApi } from './lib/api';
import { AuthGate } from './components/AuthGate';
import { HeroBanner } from './components/HeroBanner';
import { PosterCarousel } from './components/PosterCarousel';
import { MediaModal } from './components/MediaModal';
import { VideoPlayer } from './components/VideoPlayer';
import { ServerControlView } from './components/ServerControlView';

type NavTab = 'discover' | 'movies' | 'shows' | 'libraries' | 'server';

export default function App() {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [authInfo, setAuthInfo] = useState<{
    loaded: boolean;
    needsSetup: boolean;
    profiles: UserProfile[];
  }>({ loaded: false, needsSetup: false, profiles: [] });

  const [activeTab, setActiveTab] = useState<NavTab>('discover');
  const [searchQuery, setSearchQuery] = useState('');
  const [media, setMedia] = useState<MediaItem[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);

  const [selectedItem, setSelectedItem] = useState<MediaItem | null>(null);
  const [playingItem, setPlayingItem] = useState<MediaItem | null>(null);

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

  const loadMedia = useCallback(async (authToken: string) => {
    setLoadingMedia(true);
    try {
      const items = await kinoApi.listMedia(authToken);
      setMedia(items);
    } catch {
      // ignore
    } finally {
      setLoadingMedia(false);
    }
  }, []);

  useEffect(() => {
    loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    if (token) {
      loadMedia(token);
    }
  }, [token, loadMedia]);

  const handleAuthenticated = (newToken: string, newUser: UserProfile) => {
    setToken(newToken);
    setUser(newUser);
    loadAuthStatus();
  };

  const handleSignOut = () => {
    setToken(null);
    setUser(null);
    setPlayingItem(null);
    setSelectedItem(null);
    loadAuthStatus();
  };

  const handleClosePlayer = () => {
    setPlayingItem(null);
    if (token) loadMedia(token);
  };

  const filteredMedia = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return media.filter((m) => {
      if (activeTab === 'movies' && m.media_type !== 'movie') return false;
      if (activeTab === 'shows' && m.media_type !== 'episode') return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        (m.series_name || '').toLowerCase().includes(q) ||
        m.genres.toLowerCase().includes(q)
      );
    });
  }, [media, activeTab, searchQuery]);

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

  const featuredItem = filteredMedia[0] || media[0] || null;

  if (!authInfo.loaded) {
    return (
      <div className="min-h-screen bg-[#070709] flex items-center justify-center text-sm text-zinc-400">
        Initializing Kino...
      </div>
    );
  }

  if (!token || !user) {
    return (
      <AuthGate
        needsSetup={authInfo.needsSetup}
        profiles={authInfo.profiles}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const navItems: { id: NavTab; label: string }[] = [
    { id: 'discover', label: 'Discover' },
    { id: 'movies', label: 'Movies' },
    { id: 'shows', label: 'TV Shows' },
    { id: 'libraries', label: 'Libraries' },
    { id: 'server', label: 'Server' },
  ];

  return (
    <div className="min-h-screen bg-[#070709] text-[#F5F5F7]">
      {/* 3-Zone Top Bar Contract */}
      <header className="fixed top-0 inset-x-0 z-40 kino-glass border-b border-white/[0.08]">
        <div className="max-w-[1440px] mx-auto px-6 md:px-12 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('discover')}
            className="text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            Kino
          </button>

          {/* Zone 2: 5 clean single-line text navigation links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium">
            {navItems.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer border-b-2 ${
                    active
                      ? 'text-white border-amber-400'
                      : 'text-zinc-400 border-transparent hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action (Profile / Switch Account) */}
          <button
            type="button"
            onClick={handleSignOut}
            title="Switch profile or sign out"
            className="inline-flex items-center gap-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span
              className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold text-zinc-950"
              style={{ backgroundColor: user.avatar_color || '#f59e0b' }}
            >
              {user.display_name.slice(0, 1).toUpperCase()}
            </span>
            <span>{user.display_name}</span>
            <LogOut className="w-3.5 h-3.5 text-zinc-400" />
          </button>
        </div>
      </header>

      {/* Mobile tab switcher */}
      <div className="md:hidden pt-16 border-b border-white/10 bg-[#0b0c10] px-4 py-2 flex items-center gap-4 overflow-x-auto no-scrollbar">
        {navItems.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`text-xs font-medium py-1.5 whitespace-nowrap shrink-0 ${
              activeTab === tab.id ? 'text-amber-400' : 'text-zinc-400'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Viewport */}
      {activeTab === 'libraries' || activeTab === 'server' ? (
        <ServerControlView
          token={token}
          currentUser={user}
          mode={activeTab}
          onLibraryChanged={() => loadMedia(token)}
        />
      ) : (
        <main className="pb-20">
          {featuredItem && activeTab === 'discover' && !searchQuery ? (
            <HeroBanner
              item={featuredItem}
              onPlay={(item) => setPlayingItem(item)}
              onDetails={(item) => setSelectedItem(item)}
            />
          ) : (
            <div className="h-24" />
          )}

          {/* Library Search Toolbar */}
          <div className="max-w-[1440px] mx-auto px-6 md:px-12 pt-6 pb-2 flex flex-wrap items-center justify-between gap-4">
            <div className="text-xs text-zinc-400 tabular-nums">
              {loadingMedia
                ? 'Refreshing library...'
                : `${filteredMedia.length} titles ready for instant playback`}
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-2.5" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter titles, series, genres..."
                className="w-full rounded-xl bg-white/[0.04] border border-white/10 pl-10 pr-4 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
              />
            </div>
          </div>

          {filteredMedia.length === 0 && !loadingMedia ? (
            <div className="max-w-[1440px] mx-auto px-6 md:px-12 py-16 text-center">
              <p className="text-sm text-zinc-400 mb-4">
                No matching titles found in your libraries.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('libraries')}
                className="rounded-xl bg-amber-400 text-zinc-950 font-semibold text-xs px-4 py-2.5 cursor-pointer"
              >
                Manage Libraries
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              {continueWatching.length > 0 && (
                <PosterCarousel
                  title="Continue Watching"
                  items={continueWatching}
                  showProgress
                  onPlay={(item) => setPlayingItem(item)}
                  onSelect={(item) => setSelectedItem(item)}
                />
              )}

              {activeTab === 'discover' && (
                <PosterCarousel
                  title="Recently Added"
                  items={filteredMedia}
                  onPlay={(item) => setPlayingItem(item)}
                  onSelect={(item) => setSelectedItem(item)}
                />
              )}

              {(activeTab === 'discover' || activeTab === 'movies') && movies.length > 0 && (
                <PosterCarousel
                  title="Movies"
                  items={movies}
                  onPlay={(item) => setPlayingItem(item)}
                  onSelect={(item) => setSelectedItem(item)}
                />
              )}

              {(activeTab === 'discover' || activeTab === 'shows') && shows.length > 0 && (
                <PosterCarousel
                  title="TV Shows"
                  items={shows}
                  onPlay={(item) => setPlayingItem(item)}
                  onSelect={(item) => setSelectedItem(item)}
                />
              )}
            </div>
          )}
        </main>
      )}

      {selectedItem && !playingItem && (
        <MediaModal
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onPlay={(item) => {
            setSelectedItem(null);
            setPlayingItem(item);
          }}
        />
      )}

      {playingItem && (
        <VideoPlayer
          item={playingItem}
          token={token}
          onClose={handleClosePlayer}
        />
      )}
    </div>
  );
}
