import { useEffect, useState } from 'react';
import {
  FolderPlus,
  RefreshCw,
  Trash2,
  Globe,
  Copy,
  Check,
  UserPlus,
  Server,
  KeyRound,
  Sparkles,
  Search,
  StopCircle,
  Shield,
  Database,
  Users,
  Activity,
  Star,
} from 'lucide-react';
import type {
  Library,
  MediaItem,
  MetadataSearchResult,
  MetadataSettings,
  SystemStatus,
  UserProfile,
  UserRole,
} from '../types';
import { kinoApi } from '../lib/api';

interface ServerControlViewProps {
  token: string;
  currentUser: UserProfile;
  media: MediaItem[];
  onDataChanged: () => void;
}

type ControlSection = 'overview' | 'metadata' | 'libraries' | 'users';

const PROVIDER_CATALOG = [
  {
    id: 'tmdb',
    name: 'TMDB (The Movie Database)',
    badge: 'API Key',
    desc: '4K backdrops, multi-language titles (Arabic/English), ratings, and theatrical posters.',
  },
  {
    id: 'cinemeta',
    name: 'Cinemeta',
    badge: 'No Key Required',
    desc: 'Instant IMDb-linked movie & series catalog with high-res posters, backgrounds, and cast.',
  },
  {
    id: 'tvmaze',
    name: 'TVmaze',
    badge: 'No Key Required',
    desc: 'Comprehensive TV series metadata, episode guides, networks, and high-res artwork.',
  },
  {
    id: 'itunes',
    name: 'Apple iTunes Media',
    badge: 'No Key Required',
    desc: 'Crisp studio movie & TV season artwork (up to 1600px) and official Apple editorial synopses.',
  },
  {
    id: 'jikan',
    name: 'Jikan (MyAnimeList)',
    badge: 'No Key Required',
    desc: 'Dedicated anime films and series posters, scores, genres, and episode synopses.',
  },
  {
    id: 'wikipedia',
    name: 'Wikipedia REST',
    badge: 'No Key Required',
    desc: 'Editorial film summaries, release context, and archival thumbnails.',
  },
  {
    id: 'archive',
    name: 'Internet Archive',
    badge: 'No Key Required',
    desc: 'Classic, documentary, and public-domain cinema metadata & archival artwork.',
  },
];

export function ServerControlView({
  token,
  currentUser,
  media,
  onDataChanged,
}: ServerControlViewProps) {
  const isAdmin = currentUser.role === 'admin';
  const [section, setSection] = useState<ControlSection>('overview');

  const [libraries, setLibraries] = useState<Library[]>([]);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [metaSettings, setMetaSettings] = useState<MetadataSettings | null>(null);

  // Library form
  const [newLibName, setNewLibName] = useState('');
  const [newLibPath, setNewLibPath] = useState('');
  const [newLibType, setNewLibType] = useState<'movies' | 'shows' | 'mixed'>('mixed');
  const [scanning, setScanning] = useState(false);

  // Tunnel
  const [tunnelToken, setTunnelToken] = useState('');
  const [copied, setCopied] = useState(false);

  // Users
  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('member');

  // Metadata & TMDB
  const [tmdbInput, setTmdbInput] = useState('');
  const [preferredLang, setPreferredLang] = useState('en-US');
  const [enabledSources, setEnabledSources] = useState<string[]>([
    'tmdb',
    'cinemeta',
    'tvmaze',
    'itunes',
    'jikan',
    'wikipedia',
    'archive',
  ]);
  const [verifyingTmdb, setVerifyingTmdb] = useState(false);

  // Live metadata workbench
  const [selectedMediaId, setSelectedMediaId] = useState<string>(media[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState<string>(media[0]?.title || '');
  const [searchResults, setSearchResults] = useState<MetadataSearchResult[]>([]);
  const [searchingMeta, setSearchingMeta] = useState(false);

  const [notice, setNotice] = useState<{ text: string; isError?: boolean } | null>(null);

  const showNotice = (text: string, isError = false) => {
    setNotice({ text, isError });
  };

  const loadAll = async () => {
    try {
      const [libs, sys] = await Promise.all([
        kinoApi.listLibraries(token),
        kinoApi.systemStatus(token),
      ]);
      setLibraries(libs);
      setStatus(sys);

      if (isAdmin) {
        const [uList, mCfg] = await Promise.all([
          kinoApi.listUsers(token),
          kinoApi.getMetadataSettings(token),
        ]);
        setUsers(uList);
        setMetaSettings(mCfg);
        setEnabledSources(mCfg.enabled_sources);
        setPreferredLang(mCfg.preferred_lang || 'en-US');
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(() => {
      kinoApi.systemStatus(token).then(setStatus).catch(() => {});
    }, 5000);
    return () => window.clearInterval(timer);
  }, [token]);

  useEffect(() => {
    if (!selectedMediaId && media[0]) {
      setSelectedMediaId(media[0].id);
      setSearchQuery(media[0].series_name || media[0].title);
    }
  }, [media, selectedMediaId]);

  const handleScan = async () => {
    setScanning(true);
    try {
      const res = await kinoApi.scanLibraries(token);
      showNotice(`Scan complete: ${res.indexed} media items verified via ffprobe.`);
      await loadAll();
      onDataChanged();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Scan failed', true);
    } finally {
      setScanning(false);
    }
  };

  const handleAddLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await kinoApi.addLibrary(token, {
        name: newLibName.trim(),
        path: newLibPath.trim(),
        media_type: newLibType,
      });
      setNewLibName('');
      setNewLibPath('');
      showNotice('Library mounted and indexed.');
      await loadAll();
      onDataChanged();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to mount directory', true);
    }
  };

  const handleSaveMetadataConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload: { tmdb_key?: string; enabled_sources: string[]; preferred_lang: string } = {
        enabled_sources: enabledSources,
        preferred_lang: preferredLang,
      };
      if (tmdbInput.trim()) {
        payload.tmdb_key = tmdbInput.trim();
      }
      const updated = await kinoApi.saveMetadataSettings(token, payload);
      setMetaSettings(updated);
      setTmdbInput('');
      showNotice('Metadata providers and preferences saved.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to save metadata config', true);
    }
  };

  const handleVerifyTMDB = async () => {
    setVerifyingTmdb(true);
    try {
      await kinoApi.verifyTMDB(token, tmdbInput.trim() || undefined);
      showNotice('TMDB API key verified successfully.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'TMDB verification failed', true);
    } finally {
      setVerifyingTmdb(false);
    }
  };

  const handleSearchProviders = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!searchQuery.trim()) return;
    setSearchingMeta(true);
    try {
      const target = media.find((m) => m.id === selectedMediaId);
      const list = await kinoApi.searchMetadata(token, searchQuery.trim(), target?.media_type);
      setSearchResults(list);
      if (list.length === 0) {
        showNotice('No results returned from active providers.', true);
      }
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Metadata search failed', true);
    } finally {
      setSearchingMeta(false);
    }
  };

  const handleApplyMatch = async (match: MetadataSearchResult) => {
    if (!selectedMediaId) return;
    try {
      await kinoApi.applyMetadata(token, {
        media_id: selectedMediaId,
        title: match.title,
        overview: match.overview,
        poster_url: match.poster_url,
        backdrop_url: match.backdrop_url || match.poster_url,
        genres: match.genres,
        year: match.year,
      });
      showNotice(`Applied "${match.title}" from ${match.provider}.`);
      onDataChanged();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to apply metadata', true);
    }
  };

  const handleToggleSource = (id: string) => {
    setEnabledSources((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await kinoApi.createUser(token, {
        username: newUsername,
        display_name: newDisplay,
        password: newPass,
        role: newRole,
        avatar_color: newRole === 'admin' ? '#E11D48' : newRole === 'guest' ? '#8B5CF6' : '#2563EB',
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPass('');
      showNotice('User account created.');
      await loadAll();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to create user', true);
    }
  };

  const handleRoleChange = async (id: string, role: UserRole) => {
    try {
      await kinoApi.updateUserRole(token, id, role);
      await loadAll();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Role update failed', true);
    }
  };

  const handleDeleteUser = async (id: string) => {
    try {
      await kinoApi.deleteUser(token, id);
      await loadAll();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Cannot delete user', true);
    }
  };

  const handleTerminateStream = async (streamId: string) => {
    try {
      await kinoApi.terminateStream(token, streamId);
      await loadAll();
    } catch {
      // ignore
    }
  };

  const handleToggleTunnel = async () => {
    try {
      if (status?.tunnel.enabled) {
        await kinoApi.disableTunnel(token);
        showNotice('Cloudflare Tunnel stopped.');
      } else {
        await kinoApi.enableTunnel(token, tunnelToken);
        showNotice('Cloudflare Tunnel started.');
      }
      await loadAll();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Tunnel action failed', true);
    }
  };

  const tabs: { id: ControlSection; label: string; icon: typeof Activity; adminOnly?: boolean }[] = [
    { id: 'overview', label: 'Overview & Streams', icon: Activity },
    { id: 'metadata', label: 'Metadata & TMDB', icon: Sparkles, adminOnly: true },
    { id: 'libraries', label: 'Libraries', icon: Database, adminOnly: true },
    { id: 'users', label: 'Users & Roles', icon: Users, adminOnly: true },
  ];

  return (
    <div className="max-w-[1440px] mx-auto px-6 md:px-12 pt-24 pb-20 space-y-8">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">Studio Control Center</h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            Configure TMDB and keyless metadata engines, monitor live streams, manage user roles, and mount media libraries.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <a
            href="https://github.com/alyoxx/kino"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-zinc-200 font-medium text-xs px-4 py-2 transition-all whitespace-nowrap shrink-0"
          >
            <Globe className="w-3.5 h-3.5 text-zinc-400" />
            <span>github.com/alyoxx/kino</span>
          </a>

          {isAdmin && (
            <button
              type="button"
              disabled={scanning}
              onClick={handleScan}
              className="inline-flex items-center gap-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-xs px-5 py-2.5 transition-all cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} />
              <span>{scanning ? 'Scanning...' : 'Scan All Libraries'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-full bg-white/[0.04] border border-white/10 w-fit">
        {tabs
          .filter((t) => !t.adminOnly || isAdmin)
          .map((t) => {
            const Icon = t.icon;
            const active = section === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSection(t.id)}
                className={`inline-flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                  active ? 'bg-white text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.isError
              ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* SECTION: OVERVIEW */}
      {section === 'overview' && (
        <div className="space-y-8">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MetricTile label="Engine Version" value={status?.version || 'v1.0.0'} />
            <MetricTile label="Memory Usage" value={`${status?.memory_mb ?? '—'} MB`} />
            <MetricTile label="Hardware Accel" value={status?.hw_accel || 'detecting'} mono />
            <MetricTile
              label="Indexed Titles"
              value={`${status?.media_count ?? media.length} items`}
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
            {/* Active Streams */}
            <div className="rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Server className="w-4 h-4 text-rose-400" />
                  <span>Active Playback Sessions</span>
                </div>
                <span className="text-xs font-mono text-zinc-400 tabular-nums">
                  {status?.active_streams.length || 0} streaming
                </span>
              </div>

              {!status || status.active_streams.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">No active playback sessions right now.</p>
              ) : (
                <div className="divide-y divide-white/10">
                  {status.active_streams.map((st) => (
                    <div key={st.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">{st.media_title}</div>
                        <div className="text-zinc-400 mt-0.5">
                          {st.username} · {st.client_ip}
                        </div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right font-mono">
                          <div className="text-rose-400 uppercase">{st.play_mode.replace('_', ' ')}</div>
                          <div className="text-zinc-500">{st.quality}</div>
                        </div>
                        {isAdmin && (
                          <button
                            type="button"
                            title="Terminate stream"
                            onClick={() => handleTerminateStream(st.id)}
                            className="p-2 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 cursor-pointer"
                          >
                            <StopCircle className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Cloudflare Tunnel */}
            <div className="rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Globe className="w-4 h-4 text-rose-400" />
                  <span>Cloudflare Tunnel Remote Access</span>
                </div>
                <span className="text-xs text-zinc-400">
                  {status?.tunnel.enabled ? 'Connected' : 'Inactive'}
                </span>
              </div>

              {status?.tunnel.public_url && (
                <div className="flex items-center justify-between gap-2 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5">
                  <span className="text-xs font-mono text-rose-300 truncate">
                    {status.tunnel.public_url}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(status.tunnel.public_url).catch(() => {});
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1800);
                    }}
                    className="text-zinc-300 hover:text-white cursor-pointer shrink-0"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              )}

              {isAdmin && (
                <div className="space-y-3">
                  {!status?.tunnel.enabled && (
                    <input
                      type="password"
                      value={tunnelToken}
                      onChange={(e) => setTunnelToken(e.target.value)}
                      placeholder="Optional Zero Trust tunnel token (leave blank for quick URL)"
                      className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                    />
                  )}
                  <button
                    type="button"
                    onClick={handleToggleTunnel}
                    className="w-full rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white font-medium text-xs py-2.5 transition-colors cursor-pointer"
                  >
                    {status?.tunnel.enabled ? 'Disable Cloudflare Tunnel' : 'Enable Cloudflare Tunnel'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION: METADATA & TMDB */}
      {section === 'metadata' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left: TMDB API Key & Keyless Providers */}
          <form
            onSubmit={handleSaveMetadataConfig}
            className="lg:col-span-5 rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-6"
          >
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <KeyRound className="w-4 h-4 text-rose-400" />
                <span>TMDB API Configuration</span>
              </div>
              <p className="text-xs text-zinc-400 mt-1">
                Optional: paste a TMDB v3 API Key or v4 Read Access Token for 4K posters and localized synopses.
              </p>

              <div className="mt-3 space-y-2.5">
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={tmdbInput}
                    onChange={(e) => setTmdbInput(e.target.value)}
                    placeholder={
                      metaSettings?.tmdb_configured
                        ? `Configured (${metaSettings.tmdb_masked}) — enter new key to replace`
                        : 'Paste TMDB API Key or Bearer Token'
                    }
                    className="flex-1 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-xs font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                  />
                  <button
                    type="button"
                    disabled={verifyingTmdb}
                    onClick={handleVerifyTMDB}
                    className="rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 px-3.5 py-2 text-xs font-medium text-white cursor-pointer whitespace-nowrap"
                  >
                    {verifyingTmdb ? 'Testing...' : 'Verify Key'}
                  </button>
                </div>

                <div>
                  <label className="block text-xs text-zinc-400 mb-1">Metadata Language</label>
                  <select
                    value={preferredLang}
                    onChange={(e) => setPreferredLang(e.target.value)}
                    className="w-full rounded-xl bg-[#151720] border border-white/10 px-3.5 py-2 text-xs text-white focus:outline-none focus:border-rose-500"
                  >
                    <option value="en-US">English (en-US)</option>
                    <option value="ar-SA">العربية (ar-SA)</option>
                    <option value="fr-FR">Français (fr-FR)</option>
                    <option value="ja-JP">日本語 (ja-JP)</option>
                    <option value="es-ES">Español (es-ES)</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="text-sm font-semibold text-white">Active Metadata Sources</div>
              <div className="space-y-2">
                {PROVIDER_CATALOG.map((p) => {
                  const checked = enabledSources.includes(p.id);
                  return (
                    <label
                      key={p.id}
                      className="flex items-start gap-3 rounded-xl bg-white/[0.03] border border-white/10 p-3 cursor-pointer hover:border-white/25"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleSource(p.id)}
                        className="mt-1 accent-rose-500"
                      />
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-white">{p.name}</span>
                          <span
                            className={`text-[11px] ${
                              p.id === 'tmdb' ? 'text-amber-300' : 'text-emerald-400'
                            }`}
                          >
                            {p.badge}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">{p.desc}</p>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            <button
              type="submit"
              className="w-full rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm py-2.5 transition-colors cursor-pointer"
            >
              Save Provider Settings
            </button>
          </form>

          {/* Right: Live Metadata Match Workbench */}
          <div className="lg:col-span-7 rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-5">
            <div>
              <h2 className="text-base font-bold text-white">Live Metadata Enrichment Workbench</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                Pick any movie or episode in your library and fetch artwork, ratings, and descriptions across all enabled sources (including keyless TVmaze, Cinemeta, Apple iTunes, Jikan, Wikipedia, and Internet Archive).
              </p>
            </div>

            <form onSubmit={handleSearchProviders} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <select
                value={selectedMediaId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedMediaId(id);
                  const found = media.find((m) => m.id === id);
                  if (found) setSearchQuery(found.series_name || found.title);
                }}
                className="sm:col-span-4 rounded-xl bg-[#151720] border border-white/10 px-3 py-2.5 text-xs text-white focus:outline-none focus:border-rose-500"
              >
                {media.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>

              <div className="sm:col-span-5 relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Query e.g. Severance, Dune, Interstellar..."
                  className="w-full rounded-xl bg-white/5 border border-white/10 pl-9 pr-3 py-2.5 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                />
              </div>

              <button
                type="submit"
                disabled={searchingMeta}
                className="sm:col-span-3 rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-xs py-2.5 px-4 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {searchingMeta ? 'Fetching...' : 'Fetch Metadata'}
              </button>
            </form>

            <div className="space-y-3 max-h-[540px] overflow-y-auto pr-1">
              {searchResults.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/10 p-8 text-center text-xs text-zinc-500">
                  Enter any movie, series, or anime title above (for example &ldquo;Severance&rdquo;, &ldquo;Inception&rdquo;, or &ldquo;Attack on Titan&rdquo;) to pull live posters and descriptions from all active sources.
                </div>
              ) : (
                searchResults.map((res) => (
                  <div
                    key={`${res.provider}-${res.external_id}-${res.title}`}
                    className="rounded-xl bg-white/[0.03] border border-white/10 p-4 flex items-start gap-4"
                  >
                    {res.poster_url ? (
                      <img
                        src={res.poster_url}
                        alt={res.title}
                        referrerPolicy="no-referrer"
                        className="w-14 h-20 rounded-lg object-cover bg-zinc-900 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-20 rounded-lg bg-zinc-900 shrink-0" />
                    )}

                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400">
                        <span className="font-semibold text-rose-400">{res.provider}</span>
                        {res.year ? <span>· {res.year}</span> : null}
                        {res.rating ? (
                          <span className="inline-flex items-center gap-1 text-zinc-200">
                            · <Star className="w-3 h-3 fill-amber-400 text-amber-400" /> {res.rating}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-sm font-semibold text-white mt-0.5">{res.title}</div>
                      <p className="text-xs text-zinc-400 mt-1 line-clamp-2">{res.overview}</p>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleApplyMatch(res)}
                      className="rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold px-3.5 py-2 transition-colors cursor-pointer shrink-0"
                    >
                      Apply
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION: LIBRARIES */}
      {section === 'libraries' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 space-y-3">
            {libraries.map((lib) => (
              <div
                key={lib.id}
                className="rounded-2xl bg-[#0D0E14] border border-white/10 p-5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-base font-semibold text-white">
                    <span>{lib.name}</span>
                    <span className="text-xs font-normal text-zinc-400 capitalize">· {lib.media_type}</span>
                  </div>
                  <div className="mt-1 text-xs font-mono text-zinc-400 truncate">{lib.path}</div>
                  <div className="mt-2 text-xs text-zinc-500 tabular-nums">
                    {lib.item_count} media items · Last scanned{' '}
                    {lib.last_scanned ? new Date(lib.last_scanned * 1000).toLocaleString() : 'Never'}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label={`Delete ${lib.name}`}
                  onClick={async () => {
                    await kinoApi.deleteLibrary(token, lib.id);
                    await loadAll();
                    onDataChanged();
                  }}
                  className="w-10 h-10 rounded-xl hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleAddLibrary}
            className="rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <FolderPlus className="w-4 h-4 text-rose-400" />
              <span>Add Library Folder</span>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Library name</label>
              <input
                type="text"
                required
                value={newLibName}
                onChange={(e) => setNewLibName(e.target.value)}
                placeholder="4K Cinema"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Server folder path</label>
              <input
                type="text"
                required
                value={newLibPath}
                onChange={(e) => setNewLibPath(e.target.value)}
                placeholder="/mnt/media/movies"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Content type</label>
              <select
                value={newLibType}
                onChange={(e) => setNewLibType(e.target.value as 'movies' | 'shows' | 'mixed')}
                className="w-full rounded-xl bg-[#151720] border border-white/10 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-rose-500"
              >
                <option value="mixed">Mixed (Movies & Series)</option>
                <option value="movies">Movies</option>
                <option value="shows">TV Series</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm py-2.5 transition-colors cursor-pointer"
            >
              Mount & Index Folder
            </button>
          </form>
        </div>
      )}

      {/* SECTION: USERS & ROLES */}
      {section === 'users' && isAdmin && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 rounded-2xl bg-[#0D0E14] border border-white/10 divide-y divide-white/10">
            {users.map((u) => (
              <div key={u.id} className="p-5 flex items-center justify-between gap-4">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-white shrink-0"
                    style={{ backgroundColor: u.avatar_color || '#E11D48' }}
                  >
                    {u.display_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{u.display_name}</div>
                    <div className="text-xs font-mono text-zinc-400">@{u.username}</div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    value={u.role}
                    disabled={u.id === currentUser.id}
                    onChange={(e) => handleRoleChange(u.id, e.target.value as UserRole)}
                    className="rounded-lg bg-[#151720] border border-white/10 px-3 py-1.5 text-xs text-white disabled:opacity-60"
                  >
                    <option value="admin">Admin</option>
                    <option value="member">Member</option>
                    <option value="guest">Guest</option>
                  </select>

                  {u.id !== currentUser.id && (
                    <button
                      type="button"
                      aria-label={`Remove ${u.username}`}
                      onClick={() => handleDeleteUser(u.id)}
                      className="p-2 rounded-lg hover:bg-rose-500/15 text-zinc-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <form
            onSubmit={handleCreateUser}
            className="rounded-2xl bg-[#0D0E14] border border-white/10 p-6 space-y-4"
          >
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <UserPlus className="w-4 h-4 text-rose-400" />
              <span>Create Account</span>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Display name</label>
              <input
                type="text"
                required
                value={newDisplay}
                onChange={(e) => setNewDisplay(e.target.value)}
                placeholder="Omar"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Username</label>
              <input
                type="text"
                required
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                placeholder="omar"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={4}
                value={newPass}
                onChange={(e) => setNewPass(e.target.value)}
                placeholder="Min 4 chars"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">Role</label>
              <select
                value={newRole}
                onChange={(e) => setNewRole(e.target.value as UserRole)}
                className="w-full rounded-xl bg-[#151720] border border-white/10 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-rose-500"
              >
                <option value="member">Regular Member</option>
                <option value="guest">Guest</option>
                <option value="admin">Administrator</option>
              </select>
            </div>
            <button
              type="submit"
              className="w-full rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm py-2.5 transition-colors cursor-pointer"
            >
              Add User
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

function MetricTile({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-2xl bg-[#0D0E14] border border-white/10 p-5">
      <div className="text-xs text-zinc-400 mb-1.5 flex items-center gap-1.5">
        <Shield className="w-3.5 h-3.5 text-rose-400" />
        <span>{label}</span>
      </div>
      <div className={`text-xl font-bold text-white tabular-nums ${mono ? 'font-mono uppercase' : ''}`}>
        {value}
      </div>
    </div>
  );
}
