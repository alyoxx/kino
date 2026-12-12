export type UserRole = 'admin' | 'member' | 'guest';

export interface UserProfile {
  id: string;
  username: string;
  display_name: string;
  role: UserRole;
  avatar_color: string;
  created_at: number;
}

export interface MediaItem {
  id: string;
  library_id: string;
  file_path: string;
  title: string;
  original_title?: string;
  overview: string;
  media_type: 'movie' | 'episode';
  series_name?: string;
  season_number?: number;
  episode_number?: number;
  year?: number;
  container: string;
  video_codec: string;
  audio_codec: string;
  width: number;
  height: number;
  bitrate: number;
  duration: number;
  file_size: number;
  poster_url: string;
  backdrop_url: string;
  genres: string;
  added_at: number;
  progress_sec: number;
  completed: boolean;
}

export interface Library {
  id: string;
  name: string;
  path: string;
  media_type: 'movies' | 'shows' | 'mixed';
  last_scanned: number;
  created_at: number;
  item_count: number;
}

export type PlayMode = 'direct_play' | 'direct_stream' | 'transcode';

export interface SubtitleTrack {
  id: string;
  language: string;
  label: string;
  url: string;
}

export interface PlaybackNegotiation {
  session_id: string;
  play_mode: PlayMode;
  stream_url: string;
  mime_type: string;
  reason: string;
  hw_accel: string;
  subtitles: SubtitleTrack[];
  container: string;
  video_codec: string;
  audio_codec: string;
  target_quality: string;
}

export interface ActiveStream {
  id: string;
  user_id: string;
  username: string;
  media_id: string;
  media_title: string;
  play_mode: PlayMode;
  quality: string;
  client_ip: string;
  started_at: number;
  last_ping: number;
}

export interface TunnelStatus {
  enabled: boolean;
  connected: boolean;
  mode: 'quick' | 'named' | 'inactive';
  public_url: string;
  pid: number;
  last_error?: string;
}

export interface SystemStatus {
  running: boolean;
  version: string;
  uptime_sec: number;
  memory_mb: number;
  hw_accel: string;
  local_url: string;
  library_count: number;
  media_count: number;
  active_streams: ActiveStream[];
  tunnel: TunnelStatus;
  daemon: {
    installed: boolean;
    running: boolean;
    manager: string;
    unit_path: string;
  };
}

export interface MetadataSettings {
  tmdb_configured: boolean;
  tmdb_masked: string;
  enabled_sources: string[];
  preferred_lang: string;
}

export interface MetadataSearchResult {
  provider: string;
  external_id: string;
  title: string;
  year?: number;
  media_type: 'movie' | 'episode';
  overview: string;
  poster_url: string;
  backdrop_url: string;
  genres: string;
  rating?: number;
}

export interface TVMazeDiscoverItem {
  id: string;
  tvmaze_id: number;
  title: string;
  overview: string;
  year?: number;
  premiered?: string;
  rating?: number;
  weight: number;
  status: string;
  runtime: number;
  network: string;
  genres: string;
  poster_url: string;
  backdrop_url: string;
  official_site?: string;
}

export interface TVMazeHomeFeed {
  source: string;
  fetched_at: number;
  recent: TVMazeDiscoverItem[];
  top_rated: TVMazeDiscoverItem[];
  top_trending: TVMazeDiscoverItem[];
}

export interface TVMazeEpisode {
  id: number;
  name: string;
  season: number;
  number: number;
  airdate: string;
  runtime: number;
  rating?: number;
  image: string;
  summary: string;
}

export interface TVMazeCastMember {
  id: number;
  name: string;
  character: string;
  image: string;
}

export interface TVMazeShowDetails {
  show: TVMazeDiscoverItem;
  episodes: TVMazeEpisode[];
  cast: TVMazeCastMember[];
}
