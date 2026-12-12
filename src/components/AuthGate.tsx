import { useState } from 'react';
import { Lock, ArrowRight, ShieldCheck, User } from 'lucide-react';
import type { UserProfile } from '../types';
import { kinoApi } from '../lib/api';

interface AuthGateProps {
  needsSetup: boolean;
  profiles: UserProfile[];
  onAuthenticated: (token: string, user: UserProfile) => void;
}

export function AuthGate({ needsSetup, profiles, onAuthenticated }: AuthGateProps) {
  const [selectedProfile, setSelectedProfile] = useState<UserProfile | null>(
    profiles.length === 1 ? profiles[0] : null,
  );
  const [username, setUsername] = useState(needsSetup ? 'admin' : '');
  const [displayName, setDisplayName] = useState(needsSetup ? 'Admin' : '');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await kinoApi.setupAdmin({ username, display_name: displayName, password });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const targetUsername = selectedProfile ? selectedProfile.username : username;
      const res = await kinoApi.login({ username: targetUsername, password });
      onAuthenticated(res.token, res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid credentials');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen w-full flex items-center justify-center bg-[#070709] px-6 py-12 overflow-hidden">
      {/* Subtle atmospheric backdrop */}
      <div
        className="pointer-events-none absolute inset-0 opacity-35 bg-cover bg-center blur-2xl scale-105"
        style={{ backgroundImage: 'url(/src/assets/images/hero_blade_horizon_1797105980247.jpg)' }}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-[#070709]/80 via-[#070709]/85 to-[#070709]" />

      <div className="relative z-10 w-full max-w-md kino-glass border border-white/10 rounded-2xl p-8 shadow-2xl">
        <div className="mb-8">
          <p className="text-xs font-medium tracking-wider text-amber-400 mb-2">
            {needsSetup ? 'First-run server setup' : 'Private cinema server'}
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-white">
            {needsSetup ? 'Claim your Kino server' : 'Who is watching?'}
          </h1>
          <p className="mt-2 text-sm text-zinc-400 leading-relaxed">
            {needsSetup
              ? 'Create the primary administrator account to unlock media libraries, playback, and remote tunnel controls.'
              : 'Select a household profile or sign in to resume your personal watch history.'}
          </p>
        </div>

        {needsSetup ? (
          <form onSubmit={handleSetup} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Display name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Username</label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                Administrator password
              </label>
              <input
                type="password"
                required
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 4 characters"
                className="w-full rounded-xl bg-white/5 border border-white/10 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
              />
            </div>

            {error && (
              <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-300">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm py-3 px-4 transition-colors cursor-pointer disabled:opacity-60"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>{submitting ? 'Securing server...' : 'Create Administrator Account'}</span>
            </button>
          </form>
        ) : (
          <div className="space-y-6">
            {profiles.length > 0 && (
              <div className="grid grid-cols-3 gap-3">
                {profiles.map((p) => {
                  const active = selectedProfile?.id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedProfile(p);
                        setError(null);
                      }}
                      className={`group flex flex-col items-center gap-2 rounded-xl p-3 border transition-all cursor-pointer ${
                        active
                          ? 'bg-white/10 border-amber-400/70'
                          : 'bg-white/[0.03] border-white/5 hover:border-white/20'
                      }`}
                    >
                      <div
                        className="w-12 h-12 rounded-full flex items-center justify-center text-sm font-semibold text-zinc-950"
                        style={{ backgroundColor: p.avatar_color || '#f59e0b' }}
                      >
                        {p.display_name.slice(0, 2).toUpperCase()}
                      </div>
                      <div className="text-center w-full">
                        <div className="text-xs font-medium text-white truncate">{p.display_name}</div>
                        <div className="text-[11px] text-zinc-400 capitalize">{p.role}</div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              {!selectedProfile && (
                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1.5">Username</label>
                  <div className="relative">
                    <User className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
                    <input
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="username"
                      className="w-full rounded-xl bg-white/5 border border-white/10 pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-zinc-300 mb-1.5">
                  {selectedProfile ? `Password for ${selectedProfile.display_name}` : 'Password'}
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full rounded-xl bg-white/5 border border-white/10 pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400/70"
                  />
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/25 px-3.5 py-2.5 text-xs text-red-300">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-zinc-950 font-semibold text-sm py-3 px-4 transition-colors cursor-pointer disabled:opacity-60"
              >
                <span>{submitting ? 'Signing in...' : 'Enter Kino'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
