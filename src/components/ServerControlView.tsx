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
} from 'lucide-react';
import type { Library, SystemStatus, UserProfile } from '../types';
import { kinoApi } from '../lib/api';

interface ServerControlViewProps {
  token: string;
  currentUser: UserProfile;
  mode: 'libraries' | 'server';
  onLibraryChanged: () => void;
}

export function ServerControlView({
  token,
  currentUser,
  mode,
  onLibraryChanged,
}: ServerControlViewProps) {
  const [libraries, setLibraries] = useState<Library[]>([]);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [newLibName, setNewLibName] = useState('');
  const [newLibPath, setNewLibPath] = useState('');
  const [newLibType, setNewLibType] = useState<'movies' | 'shows' | 'mixed'>('mixed');
  const [scanning, setScanning] = useState(false);

  const [tunnelToken, setTunnelToken] = useState('');
  const [tunnelError, setTunnelError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const [newUsername, setNewUsername] = useState('');
  const [newDisplay, setNewDisplay] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newRole, setNewRole] = useState<'member' | 'guest'>('member');
  const [feedback, setFeedback] = useState<string | null>(null);

  const isAdmin = currentUser.role === 'admin';

  const loadAll = async () => {
    try {
      const [libs, sys] = await Promise.all([
        kinoApi.listLibraries(token),
        kinoApi.systemStatus(token),
      ]);
      setLibraries(libs);
      setStatus(sys);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(loadAll, 5000);
    return () => window.clearInterval(timer);
  }, [token]);

  const handleAddLibrary = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await kinoApi.addLibrary(token, {
        name: newLibName.trim(),
        path: newLibPath.trim(),
        media_type: newLibType,
      });
      setNewLibName('');
      setNewLibPath('');
      setFeedback('Library added and indexed.');
      await loadAll();
      onLibraryChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to add library');
    }
  };

  const handleScan = async () => {
    setScanning(true);
    setFeedback(null);
    try {
      const res = await kinoApi.scanLibraries(token);
      setFeedback(`Scan complete: ${res.indexed} media items verified.`);
      await loadAll();
      onLibraryChanged();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Scan failed');
    } finally {
      setScanning(false);
    }
  };

  const handleDeleteLib = async (id: string) => {
    try {
      await kinoApi.deleteLibrary(token, id);
      await loadAll();
      onLibraryChanged();
    } catch {
      // ignore
    }
  };

  const handleToggleTunnel = async () => {
    setTunnelError(null);
    try {
      if (status?.tunnel.enabled) {
        await kinoApi.disableTunnel(token);
      } else {
        await kinoApi.enableTunnel(token, tunnelToken);
      }
      await loadAll();
    } catch (err) {
      setTunnelError(err instanceof Error ? err.message : 'Tunnel toggle failed');
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await kinoApi.createUser(token, {
        username: newUsername,
        display_name: newDisplay,
        password: newPass,
        role: newRole,
        avatar_color: newRole === 'guest' ? '#a78bfa' : '#38bdf8',
      });
      setNewUsername('');
      setNewDisplay('');
      setNewPass('');
      setFeedback('Household profile created.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to create user');
    }
  };

  const copyURL = (url: string) => {
    navigator.clipboard?.writeText(url).catch(() => {});
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="max-w-[1440px] mx-auto px-6 md:px-12 pt-28 pb-20 space-y-10">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/10 pb-6">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-white">
            {mode === 'libraries' ? 'Media Libraries' : 'Server Control Center'}
          </h1>
          <p className="mt-1.5 text-sm text-zinc-400">
            {mode === 'libraries'
              ? 'Manage local folders indexed by ffprobe for Direct Play and on-demand HLS streaming.'
              : 'Monitor active streams, Cloudflare Tunnel access, hardware acceleration, and household accounts.'}
          </p>
        </div>

        {isAdmin && (
          <button
            type="button"
            disabled={scanning}
            onClick={handleScan}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm px-5 py-2.5 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
            <span>{scanning ? 'Scanning...' : 'Scan All Libraries'}</span>
          </button>
        )}
      </div>

      {feedback && (
        <div className="rounded-xl bg-white/[0.05] border border-white/15 px-4 py-3 text-sm text-zinc-200">
          {feedback}
        </div>
      )}

      {mode === 'libraries' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
          <div className="lg:col-span-2 space-y-3">
            {libraries.length === 0 ? (
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-8 text-center text-sm text-zinc-400">
                No media libraries configured yet. Add a folder path to start indexing.
              </div>
            ) : (
              libraries.map((lib) => (
                <div
                  key={lib.id}
                  className="rounded-2xl bg-white/[0.03] border border-white/10 p-5 flex items-center justify-between gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-base font-semibold text-white">
                      <span>{lib.name}</span>
                      <span className="text-xs font-normal text-zinc-400 capitalize">
                        · {lib.media_type}
                      </span>
                    </div>
                    <div className="mt-1 text-xs font-mono text-zinc-400 truncate">{lib.path}</div>
                    <div className="mt-2 text-xs text-zinc-500 tabular-nums">
                      {lib.item_count} media items · Last scanned{' '}
                      {lib.last_scanned ? new Date(lib.last_scanned * 1000).toLocaleString() : 'Never'}
                    </div>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      aria-label={`Delete ${lib.name}`}
                      onClick={() => handleDeleteLib(lib.id)}
                      className="w-10 h-10 rounded-xl hover:bg-red-500/15 text-zinc-400 hover:text-red-300 flex items-center justify-center transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          {isAdmin && (
            <form
              onSubmit={handleAddLibrary}
              className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 space-y-4"
            >
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <FolderPlus className="w-4 h-4 text-amber-400" />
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
                  className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Directory path on server</label>
                <input
                  type="text"
                  required
                  value={newLibPath}
                  onChange={(e) => setNewLibPath(e.target.value)}
                  placeholder="/mnt/media/movies"
                  className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm font-mono text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1">Content type</label>
                <select
                  value={newLibType}
                  onChange={(e) => setNewLibType(e.target.value as 'movies' | 'shows' | 'mixed')}
                  className="w-full rounded-xl bg-[#14151b] border border-white/10 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-amber-400/70"
                >
                  <option value="mixed">Mixed (Movies & Shows)</option>
                  <option value="movies">Movies</option>
                  <option value="shows">TV Shows</option>
                </select>
              </div>
              <button
                type="submit"
                className="w-full rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm py-2.5 transition-colors cursor-pointer"
              >
                Mount & Index Folder
              </button>
            </form>
          )}
        </div>
      ) : (
        <div className="space-y-8">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            <MetricTile label="Version" value={status?.version || 'v1.0.0'} />
            <MetricTile label="Memory Footprint" value={`${status?.memory_mb ?? '—'} MB`} />
            <MetricTile label="Hardware Accel" value={status?.hw_accel || 'detecting'} mono />
            <MetricTile
              label="Uptime"
              value={status ? `${Math.floor(status.uptime_sec / 60)}m ${status.uptime_sec % 60}s` : '—'}
              mono
            />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
            {/* Active Streams & Tunnel */}
            <div className="space-y-6">
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Server className="w-4 h-4 text-amber-400" />
                    <span>Active Streams</span>
                  </div>
                  <span className="text-xs font-mono text-zinc-400 tabular-nums">
                    {status?.active_streams.length || 0} active
                  </span>
                </div>

                {!status || status.active_streams.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-3">
                    No active playback sessions right now.
                  </p>
                ) : (
                  <div className="divide-y divide-white/10">
                    {status.active_streams.map((st) => (
                      <div key={st.id} className="py-3 flex items-center justify-between gap-4 text-xs">
                        <div className="min-w-0">
                          <div className="font-medium text-white truncate">{st.media_title}</div>
                          <div className="text-zinc-400 mt-0.5">
                            {st.username} · {st.client_ip}
                          </div>
                        </div>
                        <div className="text-right font-mono shrink-0">
                          <div className="text-amber-400 uppercase">{st.play_mode.replace('_', ' ')}</div>
                          <div className="text-zinc-500">{st.quality}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-sm font-semibold text-white">
                    <Globe className="w-4 h-4 text-amber-400" />
                    <span>Cloudflare Tunnel</span>
                  </div>
                  <span className="text-xs text-zinc-400">
                    {status?.tunnel.enabled ? 'Enabled' : 'Inactive'}
                  </span>
                </div>

                {status?.tunnel.public_url && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white/5 border border-white/10 px-3.5 py-2.5">
                    <span className="text-xs font-mono text-amber-300 truncate">
                      {status.tunnel.public_url}
                    </span>
                    <button
                      type="button"
                      onClick={() => copyURL(status.tunnel.public_url)}
                      className="text-zinc-300 hover:text-white cursor-pointer shrink-0"
                    >
                      {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    </button>
                  </div>
                )}

                {tunnelError && (
                  <p className="text-xs text-amber-300/90 leading-relaxed">{tunnelError}</p>
                )}

                {isAdmin && (
                  <div className="space-y-3">
                    {!status?.tunnel.enabled && (
                      <input
                        type="password"
                        value={tunnelToken}
                        onChange={(e) => setTunnelToken(e.target.value)}
                        placeholder="Optional Cloudflare Zero Trust token (blank = quick URL)"
                        className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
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

            {/* Household User Creation */}
            {isAdmin && (
              <form
                onSubmit={handleCreateUser}
                className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 space-y-4"
              >
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  <UserPlus className="w-4 h-4 text-amber-400" />
                  <span>Add Household or Guest Account</span>
                </div>
                <p className="text-xs text-zinc-400">
                  Each member maintains isolated Continue Watching queues and resume timestamps.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Display name</label>
                    <input
                      type="text"
                      required
                      value={newDisplay}
                      onChange={(e) => setNewDisplay(e.target.value)}
                      placeholder="Maya"
                      className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Username</label>
                    <input
                      type="text"
                      required
                      value={newUsername}
                      onChange={(e) => setNewUsername(e.target.value)}
                      placeholder="maya"
                      className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Password</label>
                    <input
                      type="password"
                      required
                      minLength={4}
                      value={newPass}
                      onChange={(e) => setNewPass(e.target.value)}
                      placeholder="Min 4 chars"
                      className="w-full rounded-xl bg-white/5 border border-white/10 px-3.5 py-2 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-zinc-400 mb-1">Role</label>
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value as 'member' | 'guest')}
                      className="w-full rounded-xl bg-[#14151b] border border-white/10 px-3.5 py-2 text-sm text-white focus:outline-none focus:border-amber-400/70"
                    >
                      <option value="member">Family Member</option>
                      <option value="guest">Guest</option>
                    </select>
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-xl bg-white hover:bg-zinc-200 text-zinc-950 font-semibold text-sm py-2.5 transition-colors cursor-pointer"
                >
                  Create Profile
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function MetricTile({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-5">
      <div className="text-xs text-zinc-400 mb-1.5">{label}</div>
      <div className={`text-xl font-semibold text-white tabular-nums ${mono ? 'font-mono uppercase' : ''}`}>
        {value}
      </div>
    </div>
  );
}
