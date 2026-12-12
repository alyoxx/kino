import type {
  Library,
  MediaItem,
  MetadataSearchResult,
  MetadataSettings,
  PlaybackNegotiation,
  SystemStatus,
  TVMazeHomeFeed,
  TVMazeShowDetails,
  TunnelStatus,
  UserProfile,
  UserRole,
} from '../types';
import type { ClientCapabilities } from './capabilities';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(
  url: string,
  token: string | null,
  init: RequestInit = {},
): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const resp = await fetch(url, { ...init, headers });
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.error) msg = data.error;
    } catch {
      // ignore
    }
    throw new ApiError(resp.status, msg);
  }
  return resp.json() as Promise<T>;
}

export const kinoApi = {
  authStatus: () =>
    request<{ needs_setup: boolean; profiles: UserProfile[] }>('/api/auth/status', null),

  publicCatalog: () => request<MediaItem[]>('/api/catalog', null),

  discoverTVMaze: () => request<TVMazeHomeFeed>('/api/discover/tvmaze', null),

  discoverTVMazeShow: (id: number) =>
    request<TVMazeShowDetails>(`/api/discover/tvmaze/${id}`, null),

  setupAdmin: (payload: { username: string; display_name: string; password: string }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/setup', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  register: (payload: {
    username: string;
    display_name: string;
    password: string;
    avatar_color: string;
  }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/register', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    request<{ token: string; user: UserProfile }>('/api/auth/login', null, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  createUser: (
    token: string,
    payload: {
      username: string;
      display_name: string;
      role: UserRole;
      password: string;
      avatar_color: string;
    },
  ) =>
    request<UserProfile>('/api/auth/users', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  listUsers: (token: string) => request<UserProfile[]>('/api/users', token),

  updateUserRole: (token: string, id: string, role: UserRole) =>
    request<{ updated: boolean }>(`/api/users/${id}/role`, token, {
      method: 'PATCH',
      body: JSON.stringify({ role }),
    }),

  deleteUser: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/api/users/${id}`, token, { method: 'DELETE' }),

  listMedia: (token: string) => request<MediaItem[]>('/api/media', token),

  listWatchlist: (token: string) => request<string[]>('/api/watchlist', token),

  toggleWatchlist: (token: string, id: string) =>
    request<{ in_watchlist: boolean }>(`/api/watchlist/${id}`, token, { method: 'POST' }),

  listLibraries: (token: string) => request<Library[]>('/api/libraries', token),

  addLibrary: (
    token: string,
    payload: { name: string; path: string; media_type: 'movies' | 'shows' | 'mixed' },
  ) =>
    request<Library>('/api/libraries', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  deleteLibrary: (token: string, id: string) =>
    request<{ deleted: boolean }>(`/api/libraries/${id}`, token, { method: 'DELETE' }),

  scanLibraries: (token: string) =>
    request<{ indexed: number }>('/api/libraries/scan', token, { method: 'POST' }),

  negotiatePlayback: (
    token: string,
    media_id: string,
    capabilities: ClientCapabilities,
  ) =>
    request<PlaybackNegotiation>('/api/playback/negotiate', token, {
      method: 'POST',
      body: JSON.stringify({ media_id, capabilities }),
    }),

  saveProgress: (
    token: string,
    payload: {
      media_id: string;
      session_id: string;
      play_mode: string;
      quality: string;
      position_sec: number;
      duration_sec: number;
      stopped?: boolean;
    },
  ) =>
    request<{ saved: boolean }>('/api/progress', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  systemStatus: (token: string) => request<SystemStatus>('/api/system/status', token),

  terminateStream: (token: string, id: string) =>
    request<{ terminated: boolean }>(`/api/streams/${id}`, token, { method: 'DELETE' }),

  enableTunnel: (token: string, tunnelToken?: string) =>
    request<TunnelStatus>('/api/tunnel/enable', token, {
      method: 'POST',
      body: JSON.stringify({ token: tunnelToken || '' }),
    }),

  disableTunnel: (token: string) =>
    request<TunnelStatus>('/api/tunnel/disable', token, { method: 'POST' }),

  checkUpdate: (token: string) =>
    request<{
      current_version: string;
      latest_version: string;
      update_available: boolean;
      release_url: string;
    }>('/api/system/update', token),

  getMetadataSettings: (token: string) =>
    request<MetadataSettings>('/api/settings/metadata', token),

  saveMetadataSettings: (
    token: string,
    payload: { tmdb_key?: string; enabled_sources?: string[]; preferred_lang?: string },
  ) =>
    request<MetadataSettings>('/api/settings/metadata', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  verifyTMDB: (token: string, tmdb_key?: string) =>
    request<{ valid: boolean }>('/api/settings/tmdb/verify', token, {
      method: 'POST',
      body: JSON.stringify({ tmdb_key: tmdb_key || '' }),
    }),

  searchMetadata: (token: string, query: string, media_type?: string) =>
    request<MetadataSearchResult[]>('/api/metadata/search', token, {
      method: 'POST',
      body: JSON.stringify({ query, media_type: media_type || '' }),
    }),

  applyMetadata: (
    token: string,
    payload: {
      media_id: string;
      title: string;
      overview: string;
      poster_url: string;
      backdrop_url: string;
      genres: string;
      year?: number;
    },
  ) =>
    request<MediaItem>('/api/metadata/apply', token, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
