import { useState } from 'react';
import { Lock, ArrowRight, ShieldCheck, UserPlus, User, X } from 'lucide-react';
import { motion } from 'motion/react';
import type { UserProfile } from '../types';
import { kinoApi } from '../lib/api';

interface AuthModalProps {
  needsSetup: boolean;
  profiles: UserProfile[];
  initialMode?: 'signin' | 'register' | 'setup';
  onClose?: () => void;
  onAuthenticated: (token: string, user: UserProfile) => void;
}

const AVATAR_COLORS = ['#E11D48', '#2563EB', '#10B981', '#F59E0B', '#8B5CF6', '#EC4899'];

export function AuthModal({
  needsSetup,
  profiles,
  initialMode,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const defaultTab = initialMode || (needsSetup ? 'setup' : profiles.length > 0 ? 'signin' : 'register');
  const [tab, setTab] = useState<'signin' | 'register' | 'setup'>(defaultTab);

  const [selectedProfile, setSelectedProfile] = useState<UserProfile | null>(
    profiles.length === 1 ? profiles[0] : null,
  );
  const [username, setUsername] = useState(tab === 'setup' ? 'admin' : '');
  const [displayName, setDisplayName] = useState(tab === 'setup' ? 'Admin' : '');
  const [password, setPassword] = useState('');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      if (tab === 'setup') {
        const res = await kinoApi.setupAdmin({ username, display_name: displayName, password });
        onAuthenticated(res.token, res.user);
      } else if (tab === 'register') {
        const res = await kinoApi.register({
          username,
          display_name: displayName,
          password,
          avatar_color: avatarColor,
        });
        onAuthenticated(res.token, res.user);
      } else {
        const targetUsername = selectedProfile ? selectedProfile.username : username;
        const res = await kinoApi.login({ username: targetUsername, password });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-md p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-md kino-glass border border-white/15 rounded-2xl p-7 shadow-2xl"
      >
        {onClose && (
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="absolute top-5 right-5 w-9 h-9 rounded-full bg-white/5 hover:bg-white/15 flex items-center justify-center text-zinc-300 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}

        <div className="mb-6">
          <div className="text-xs font-semibold tracking-wider text-rose-400 mb-1.5">
            {tab === 'setup'
              ? 'Server Owner Setup'
              : tab === 'register'
                ? 'Open Membership'
                : 'Welcome Back'}
          </div>
          <h2 className="text-2xl font-bold tracking-tight text-white">
            {tab === 'setup'
              ? 'Claim Kino Server'
              : tab === 'register'
                ? 'Create Your Account'
                : 'Sign In to Kino'}
          </h2>
        </div>

        {/* Mode Switcher Tabs */}
        <div className="flex items-center gap-1 p-1 rounded-full bg-white/[0.05] border border-white/10 mb-6">
          <button
            type="button"
            onClick={() => {
              setTab('signin');
              setError(null);
            }}
            className={`flex-1 py-1.5 text-xs font-medium rounded-full transition-all cursor-pointer ${
              tab === 'signin' ? 'bg-white text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setSelectedProfile(null);
              setError(null);
            }}
            className={`flex-1 py-1.5 text-xs font-medium rounded-full transition-all cursor-pointer ${
              tab === 'register' ? 'bg-white text-zinc-950 font-semibold' : 'text-zinc-400 hover:text-white'
            }`}
          >
            Create Account
          </button>
          {needsSetup && (
            <button
              type="button"
              onClick={() => {
                setTab('setup');
                setUsername('admin');
                setDisplayName('Admin');
                setError(null);
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded-full transition-all cursor-pointer ${
                tab === 'setup' ? 'bg-rose-600 text-white font-semibold' : 'text-rose-300 hover:text-white'
              }`}
            >
              Claim Admin
            </button>
          )}
        </div>

        {tab === 'signin' && profiles.length > 0 && (
          <div className="grid grid-cols-3 gap-2.5 mb-5">
            {profiles.slice(0, 6).map((p) => {
              const active = selectedProfile?.id === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedProfile(active ? null : p);
                    setError(null);
                  }}
                  className={`flex flex-col items-center gap-1.5 rounded-xl p-2.5 border transition-all cursor-pointer ${
                    active
                      ? 'bg-white/10 border-rose-500'
                      : 'bg-white/[0.03] border-white/5 hover:border-white/20'
                  }`}
                >
                  <div
                    className="w-10 h-10 rounded-full flex items-center justify-center text-xs font-bold text-white"
                    style={{ backgroundColor: p.avatar_color || '#E11D48' }}
                  >
                    {p.display_name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="text-xs font-medium text-white truncate w-full text-center">
                    {p.display_name}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          {(tab === 'register' || tab === 'setup') && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-1.5">Display name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Layla"
                className="w-full rounded-xl bg-white/[0.06] border border-white/10 px-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
          )}

          {(tab !== 'signin' || !selectedProfile) && (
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
                  className="w-full rounded-xl bg-white/[0.06] border border-white/10 pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
                />
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-zinc-300 mb-1.5">
              {tab === 'signin' && selectedProfile
                ? `Password for ${selectedProfile.display_name}`
                : 'Password'}
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-3" />
              <input
                type="password"
                required
                minLength={4}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 4 characters"
                className="w-full rounded-xl bg-white/[0.06] border border-white/10 pl-10 pr-4 py-2.5 text-sm text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
              />
            </div>
          </div>

          {tab === 'register' && (
            <div>
              <label className="block text-xs font-medium text-zinc-300 mb-2">Profile color</label>
              <div className="flex items-center gap-2.5">
                {AVATAR_COLORS.map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() => setAvatarColor(col)}
                    className={`w-7 h-7 rounded-full transition-transform cursor-pointer ${
                      avatarColor === col ? 'ring-2 ring-white scale-110' : 'opacity-70 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
            </div>
          )}

          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full mt-2 inline-flex items-center justify-center gap-2 rounded-full bg-rose-600 hover:bg-rose-500 text-white font-semibold text-sm py-3 px-4 transition-all cursor-pointer disabled:opacity-60"
          >
            {tab === 'setup' ? (
              <ShieldCheck className="w-4 h-4" />
            ) : tab === 'register' ? (
              <UserPlus className="w-4 h-4" />
            ) : (
              <ArrowRight className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? 'Please wait...'
                : tab === 'setup'
                  ? 'Claim Administrator Account'
                  : tab === 'register'
                    ? 'Create Free Account'
                    : 'Sign In'}
            </span>
          </button>
        </form>
      </motion.div>
    </div>
  );
}
