import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer as createViteServer } from 'vite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import dotenv from 'dotenv';

dotenv.config();

const execFileAsync = promisify(execFile);
const PORT = 3000;
const ROOT_DIR = process.cwd();
const DATA_DIR = path.resolve(ROOT_DIR, '.kino-preview');
const SAMPLE_MEDIA_DIR = path.join(DATA_DIR, 'media');
const TRANSCODE_DIR = path.join(DATA_DIR, 'transcodes');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const JWT_SECRET = process.env.KINO_JWT_SECRET || crypto.randomBytes(32).toString('hex');

interface UserRecord {
  id: string;
  username: string;
  display_name: string;
  role: 'admin' | 'member' | 'guest';
  password_hash: string;
  avatar_color: string;
  created_at: number;
}

interface LibraryRecord {
  id: string;
  name: string;
  path: string;
  media_type: 'movies' | 'shows' | 'mixed';
  last_scanned: number;
  created_at: number;
}

interface MediaRecord {
  id: string;
  library_id: string;
  file_path: string;
  title: string;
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
}

interface SubtitleRecord {
  id: string;
  media_id: string;
  language: string;
  label: string;
  format: 'srt' | 'vtt';
  file_path: string;
}

interface WatchProgressRecord {
  user_id: string;
  media_id: string;
  position_sec: number;
  duration_sec: number;
  completed: boolean;
  updated_at: number;
}

interface ActiveStreamRecord {
  id: string;
  user_id: string;
  username: string;
  media_id: string;
  media_title: string;
  play_mode: 'direct_play' | 'direct_stream' | 'transcode';
  quality: string;
  client_ip: string;
  started_at: number;
  last_ping: number;
}

interface WatchlistEntry {
  user_id: string;
  media_id: string;
  added_at: number;
}

interface MetadataSettings {
  tmdb_key: string;
  enabled_sources: string[];
  preferred_lang: string;
}

interface StoreData {
  users: UserRecord[];
  libraries: LibraryRecord[];
  media: MediaRecord[];
  subtitles: SubtitleRecord[];
  progress: WatchProgressRecord[];
  watchlist: WatchlistEntry[];
  metadata_settings: MetadataSettings;
  tunnel: {
    enabled: boolean;
    connected: boolean;
    mode: 'quick' | 'named' | 'inactive';
    public_url: string;
    pid: number;
    last_error?: string;
  };
}

interface Claims {
  sub: string;
  username: string;
  display_name: string;
  role: 'admin' | 'member' | 'guest';
  exp: number;
}

interface AuthedRequest extends Request {
  claims?: Claims;
}

const DEFAULT_METADATA_SOURCES = ['tmdb', 'cinemeta', 'tvmaze', 'itunes', 'jikan', 'wikipedia', 'archive'];
const activeStreams = new Map<string, ActiveStreamRecord>();
const transcodeSessions = new Map<string, { dir: string; proc: ChildProcess; lastAccess: number }>();
let tunnelProc: ChildProcess | null = null;
const startedAt = Date.now();
let hwAccelCache = 'software';

function ensureDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SAMPLE_MEDIA_DIR, { recursive: true });
  fs.mkdirSync(TRANSCODE_DIR, { recursive: true });
}

function loadStore(): StoreData {
  ensureDirs();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as Partial<StoreData>;
      return {
        users: parsed.users || [],
        libraries: parsed.libraries || [],
        media: parsed.media || [],
        subtitles: parsed.subtitles || [],
        progress: parsed.progress || [],
        watchlist: parsed.watchlist || [],
        metadata_settings: parsed.metadata_settings || {
          tmdb_key: process.env.TMDB_API_KEY || '',
          enabled_sources: DEFAULT_METADATA_SOURCES,
          preferred_lang: 'en-US',
        },
        tunnel: parsed.tunnel || {
          enabled: false,
          connected: false,
          mode: 'inactive',
          public_url: '',
          pid: 0,
        },
      };
    } catch {
      // fall through
    }
  }
  const initial: StoreData = {
    users: [],
    libraries: [],
    media: [],
    subtitles: [],
    progress: [],
    watchlist: [],
    metadata_settings: {
      tmdb_key: process.env.TMDB_API_KEY || '',
      enabled_sources: DEFAULT_METADATA_SOURCES,
      preferred_lang: 'en-US',
    },
    tunnel: {
      enabled: false,
      connected: false,
      mode: 'inactive',
      public_url: '',
      pid: 0,
    },
  };
  saveStore(initial);
  return initial;
}

function saveStore(data: StoreData) {
  fs.writeFileSync(STORE_PATH, JSON.stringify(data, null, 2), { mode: 0o600 });
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, stored: string): boolean {
  const [salt, expectedHex] = stored.split(':');
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function signToken(claims: Omit<Claims, 'exp'>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 7 * 86400 }),
  ).toString('base64url');
  const unsigned = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(unsigned).digest('base64url');
  return `${unsigned}.${sig}`;
}

function parseToken(token: string): Claims | null {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const unsigned = `${parts[0]}.${parts[1]}`;
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(unsigned).digest();
  const provided = Buffer.from(parts[2], 'base64url');
  if (expected.length !== provided.length || !crypto.timingSafeEqual(expected, provided)) {
    return null;
  }
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Claims;
    if (Date.now() / 1000 > claims.exp) return null;
    return claims;
  } catch {
    return null;
  }
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : queryToken;
  if (!token) {
    res.status(401).json({ error: 'authentication required' });
    return;
  }
  const claims = parseToken(token);
  if (!claims) {
    res.status(401).json({ error: 'invalid or expired session' });
    return;
  }
  req.claims = claims;
  next();
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!req.claims || req.claims.role !== 'admin') {
    res.status(403).json({ error: 'admin privileges required' });
    return;
  }
  next();
}

async function detectHWAccel(): Promise<string> {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-hide_banner', '-encoders']);
    if (process.platform === 'darwin' && stdout.includes('h264_videotoolbox')) return 'videotoolbox';
    if (process.platform === 'linux') {
      if (fs.existsSync('/dev/dri/renderD128') && stdout.includes('h264_vaapi')) return 'vaapi';
      if (stdout.includes('h264_nvenc')) return 'nvenc';
      if (stdout.includes('h264_qsv')) return 'qsv';
    }
  } catch {
    // ignore
  }
  return 'software';
}

interface CatalogSeed {
  filename: string;
  imageRel: string;
  title: string;
  overview: string;
  media_type: 'movie' | 'episode';
  series_name?: string;
  season_number?: number;
  episode_number?: number;
  year?: number;
  genres: string;
  poster_url: string;
  backdrop_url: string;
  freq: number;
  srt?: string;
}

const INITIAL_REELS: CatalogSeed[] = [
  {
    filename: 'Blade Horizon (2025).mp4',
    imageRel: 'src/assets/images/hero_blade_horizon_1797105980247.jpg',
    title: 'Blade Horizon',
    overview:
      'An archivist stationed at the North Atlantic telemetry array intercepts an anomalous deep-ocean acoustic signal that predates modern civilization.',
    media_type: 'movie',
    year: 2025,
    genres: 'Sci-Fi · Mystery',
    poster_url: '/src/assets/images/hero_blade_horizon_1797105980247.jpg',
    backdrop_url: '/src/assets/images/hero_blade_horizon_1797105980247.jpg',
    freq: 196,
    srt: `1\n00:00:00,400 --> 00:00:04,500\nNorth Atlantic Array — Log 442. Direct Play active.\n\n2\n00:00:04,800 --> 00:00:09,500\n"Signal integrity nominal. Zero transcode overhead."\n`,
  },
  {
    filename: 'Solaris Drift (2024).mkv',
    imageRel: 'src/assets/images/poster_solaris_drift_1797105980538.jpg',
    title: 'Solaris Drift',
    overview:
      'During the final orbital eclipse of Station Helios, a solo flight engineer must decide whether to burn the reserve thrusters or remain in silent orbit.',
    media_type: 'movie',
    year: 2024,
    genres: 'Sci-Fi · Drama',
    poster_url: '/src/assets/images/poster_solaris_drift_1797105980538.jpg',
    backdrop_url: '/src/assets/images/poster_solaris_drift_1797105980538.jpg',
    freq: 220,
    srt: `1\n00:00:00,500 --> 00:00:04,600\nMKV container detected — remuxing on-the-fly via Direct Stream.\n\n2\n00:00:05,000 --> 00:00:09,500\nHelios Orbital Station entering eclipse corridor.\n`,
  },
  {
    filename: 'Nordic Silence - S01E01 - Fjord.mp4',
    imageRel: 'src/assets/images/poster_nordic_silence_1797105980637.jpg',
    title: 'Fjord',
    overview:
      'Inspector Lindqvist retreats to a remote timber cabin along the Tromsø fjord, only to uncover an abandoned maritime tape archive beneath the pier.',
    media_type: 'episode',
    series_name: 'Nordic Silence',
    season_number: 1,
    episode_number: 1,
    year: 2025,
    genres: 'Thriller · Nordic Noir',
    poster_url: '/src/assets/images/poster_nordic_silence_1797105980637.jpg',
    backdrop_url: '/src/assets/images/poster_nordic_silence_1797105980637.jpg',
    freq: 246.94,
    srt: `1\n00:00:00,500 --> 00:00:04,500\nTromsø Fjord — Winter Solstice.\n\n2\n00:00:05,000 --> 00:00:09,200\nEpisode 1: Fjord.\n`,
  },
  {
    filename: 'Midnight Kyoto (2023).mp4',
    imageRel: 'src/assets/images/poster_midnight_kyoto_1797105980725.jpg',
    title: 'Midnight Kyoto',
    overview:
      'Over the course of one rain-soaked night in Gion, a jazz vinyl restorer traces the origin of an unmarked acetate pressing left on his counter.',
    media_type: 'movie',
    year: 2023,
    genres: 'Drama · Music',
    poster_url: '/src/assets/images/poster_midnight_kyoto_1797105980725.jpg',
    backdrop_url: '/src/assets/images/poster_midnight_kyoto_1797105980725.jpg',
    freq: 261.63,
  },
  {
    filename: 'Monolith Pulse - S01E02 - Transit.mkv',
    imageRel: 'src/assets/images/poster_monolith_pulse_1797105981363.jpg',
    title: 'Transit',
    overview:
      'At the Atacama concrete observatory, astronomers capture a repeatable sub-millisecond radio burst aligned with a rogue interstellar transit.',
    media_type: 'episode',
    series_name: 'Monolith Pulse',
    season_number: 1,
    episode_number: 2,
    year: 2025,
    genres: 'Sci-Fi · Documentary',
    poster_url: '/src/assets/images/poster_monolith_pulse_1797105981363.jpg',
    backdrop_url: '/src/assets/images/poster_monolith_pulse_1797105981363.jpg',
    freq: 293.66,
  },
  {
    filename: 'Atelier Glass (2024).mp4',
    imageRel: 'src/assets/images/poster_atelier_glass_1797105981822.jpg',
    title: 'Atelier Glass',
    overview:
      'An intimate portrait of a master cellist preparing a 17th-century instrument for a single nocturnal recording inside a resonant walnut hall.',
    media_type: 'movie',
    year: 2024,
    genres: 'Documentary · Arts',
    poster_url: '/src/assets/images/poster_atelier_glass_1797105981822.jpg',
    backdrop_url: '/src/assets/images/poster_atelier_glass_1797105981822.jpg',
    freq: 329.63,
  },
];

async function probeFile(filePath: string) {
  try {
    const { stdout } = await execFileAsync('ffprobe', [
      '-v',
      'quiet',
      '-print_format',
      'json',
      '-show_format',
      '-show_streams',
      filePath,
    ]);
    return JSON.parse(stdout);
  } catch {
    return null;
  }
}

async function encodeSeedItem(seed: CatalogSeed, outPath: string, imgPath: string) {
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) return;
  if (!fs.existsSync(imgPath)) return;
  await execFileAsync('ffmpeg', [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-loop',
    '1',
    '-framerate',
    '5',
    '-i',
    imgPath,
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${seed.freq}:duration=8`,
    '-vf',
    'scale=960:540:force_original_aspect_ratio=decrease,pad=960:540:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-tune',
    'stillimage',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-t',
    '8',
    '-shortest',
    outPath,
  ]);
}

async function seedRealMediaLibrary(store: StoreData) {
  if (store.libraries.length > 0 && store.media.length > 0) return;

  const libId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  store.libraries = [
    {
      id: libId,
      name: 'Cinema Vault',
      path: SAMPLE_MEDIA_DIR,
      media_type: 'mixed',
      last_scanned: now,
      created_at: now,
    },
  ];

  for (let i = 0; i < INITIAL_REELS.length; i++) {
    const seed = INITIAL_REELS[i];
    const outPath = path.join(SAMPLE_MEDIA_DIR, seed.filename);
    const ext = path.extname(outPath).slice(1).toLowerCase();
    const mediaId = crypto.randomUUID();

    if (seed.srt) {
      const srtPath = outPath.replace(/\.(mp4|mkv)$/i, '.en.srt');
      if (!fs.existsSync(srtPath)) {
        fs.writeFileSync(srtPath, seed.srt, 'utf8');
      }
    }

    store.media.push({
      id: mediaId,
      library_id: libId,
      file_path: outPath,
      title: seed.title,
      overview: seed.overview,
      media_type: seed.media_type,
      series_name: seed.series_name,
      season_number: seed.season_number,
      episode_number: seed.episode_number,
      year: seed.year,
      container: ext,
      video_codec: 'h264',
      audio_codec: 'aac',
      width: 960,
      height: 540,
      bitrate: 420000,
      duration: 8,
      file_size: fs.existsSync(outPath) ? fs.statSync(outPath).size : 240000,
      poster_url: seed.poster_url,
      backdrop_url: seed.backdrop_url,
      genres: seed.genres,
      added_at: now - i * 3600,
    });

    const srtPath = outPath.replace(/\.(mp4|mkv)$/i, '.en.srt');
    if (fs.existsSync(srtPath)) {
      store.subtitles.push({
        id: crypto.randomUUID(),
        media_id: mediaId,
        language: 'en',
        label: 'English',
        format: 'srt',
        file_path: srtPath,
      });
    }
  }
  saveStore(store);

  // Encode real playable video files in background without blocking HTTP startup
  void (async () => {
    for (const seed of INITIAL_REELS) {
      const outPath = path.join(SAMPLE_MEDIA_DIR, seed.filename);
      const imgPath = path.resolve(ROOT_DIR, seed.imageRel);
      try {
        await encodeSeedItem(seed, outPath, imgPath);
        if (fs.existsSync(outPath)) {
          const stat = fs.statSync(outPath);
          const probe = await probeFile(outPath);
          const latest = loadStore();
          const rec = latest.media.find((m) => m.file_path === outPath);
          if (rec && probe) {
            const vStream = probe.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
            const aStream = probe.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
            rec.file_size = stat.size;
            rec.video_codec = (vStream?.codec_name || 'h264').toLowerCase();
            rec.audio_codec = (aStream?.codec_name || 'aac').toLowerCase();
            rec.width = vStream?.width || 960;
            rec.height = vStream?.height || 540;
            rec.bitrate = Number(probe.format?.bit_rate || 420000);
            rec.duration = Number(probe.format?.duration || 8);
            saveStore(latest);
          }
        }
      } catch {
        // continue
      }
    }
  })();
}

async function scanDirectoryIntoStore(store: StoreData, lib: LibraryRecord): Promise<number> {
  if (!fs.existsSync(lib.path) || !fs.statSync(lib.path).isDirectory()) return 0;
  const exts = new Set(['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi']);
  let count = 0;

  const walk = async (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (!exts.has(ext)) continue;

      const stat = fs.statSync(full);
      const probe = await probeFile(full);
      const vStream = probe?.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
      const aStream = probe?.streams?.find((s: { codec_type: string }) => s.codec_type === 'audio');
      const existing = store.media.find((m) => m.file_path === full);
      const id = existing?.id || crypto.randomUUID();
      const base = path.basename(entry.name, ext).replace(/[._]/g, ' ');
      const item: MediaRecord = {
        id,
        library_id: lib.id,
        file_path: full,
        title: existing?.title || base,
        overview: existing?.overview || `Indexed from ${lib.name} (${ext.slice(1).toUpperCase()})`,
        media_type: lib.media_type === 'shows' ? 'episode' : existing?.media_type || 'movie',
        year: existing?.year || 2025,
        container: ext.slice(1),
        video_codec: (vStream?.codec_name || 'h264').toLowerCase(),
        audio_codec: (aStream?.codec_name || 'aac').toLowerCase(),
        width: vStream?.width || 1280,
        height: vStream?.height || 720,
        bitrate: Number(probe?.format?.bit_rate || 1200000),
        duration: Number(probe?.format?.duration || 10),
        file_size: stat.size,
        poster_url: existing?.poster_url || '/src/assets/images/poster_monolith_pulse_1797105981363.jpg',
        backdrop_url: existing?.backdrop_url || '/src/assets/images/hero_blade_horizon_1797105980247.jpg',
        genres: existing?.genres || 'Library',
        added_at: existing?.added_at || Math.floor(stat.mtimeMs / 1000),
      };
      if (existing) {
        Object.assign(existing, item);
      } else {
        store.media.unshift(item);
      }
      count++;
    }
  };

  await walk(lib.path);
  lib.last_scanned = Math.floor(Date.now() / 1000);
  saveStore(store);
  return count;
}

function decidePlayback(
  item: MediaRecord,
  caps: { containers?: string[]; video_codecs?: string[]; audio_codecs?: string[]; requested_quality?: string; force_mode?: string },
) {
  const q = (caps.requested_quality || 'auto').toLowerCase();
  if (caps.force_mode === 'transcode' || (q !== 'auto' && q !== 'original')) {
    return {
      play_mode: 'transcode' as const,
      target_quality: q === 'auto' ? '720p' : q,
      reason: `Adaptive HLS transcoding at ${q === 'auto' ? '720p' : q}`,
    };
  }
  const containers = (caps.containers || []).map((c) => c.toLowerCase());
  const vCodecs = (caps.video_codecs || []).map((c) => c.toLowerCase());
  const aCodecs = (caps.audio_codecs || []).map((c) => c.toLowerCase());

  const containerOK = containers.includes(item.container.toLowerCase());
  const videoOK = vCodecs.includes(item.video_codec.toLowerCase());
  const audioOK = aCodecs.includes(item.audio_codec.toLowerCase());

  if (containerOK && videoOK && audioOK) {
    return {
      play_mode: 'direct_play' as const,
      target_quality: 'original',
      reason: 'Native container & codecs supported by browser — zero CPU transcoding',
    };
  }
  if (videoOK && audioOK) {
    return {
      play_mode: 'direct_stream' as const,
      target_quality: 'original',
      reason: `${item.container.toUpperCase()} remuxed on-the-fly (-c copy) to fragmented MP4`,
    };
  }
  return {
    play_mode: 'transcode' as const,
    target_quality: '1080p',
    reason: `Transcoding incompatible codec (${item.video_codec}/${item.audio_codec})`,
  };
}

interface MetadataSearchResult {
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

async function searchAllMetadataProviders(
  query: string,
  mediaType: string,
  settings: MetadataSettings,
): Promise<MetadataSearchResult[]> {
  const enabled = new Set(settings.enabled_sources?.length ? settings.enabled_sources : DEFAULT_METADATA_SOURCES);
  const lang = settings.preferred_lang || 'en-US';
  const tasks: Promise<MetadataSearchResult[]>[] = [];

  if (enabled.has('tmdb') && settings.tmdb_key) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const ep =
          mediaType === 'movie'
            ? 'https://api.themoviedb.org/3/search/movie'
            : mediaType === 'episode' || mediaType === 'series'
              ? 'https://api.themoviedb.org/3/search/tv'
              : 'https://api.themoviedb.org/3/search/multi';
        const u = new URL(ep);
        u.searchParams.set('query', query);
        u.searchParams.set('language', lang);
        const headers: Record<string, string> = {};
        if (settings.tmdb_key.startsWith('eyJ')) {
          headers.Authorization = `Bearer ${settings.tmdb_key}`;
        } else {
          u.searchParams.set('api_key', settings.tmdb_key);
        }
        const r = await fetch(u.toString(), { headers, signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          results?: Array<{
            id: number;
            title?: string;
            name?: string;
            overview?: string;
            poster_path?: string;
            backdrop_path?: string;
            release_date?: string;
            first_air_date?: string;
            media_type?: string;
            vote_average?: number;
          }>;
        };
        return (data.results || []).slice(0, 5).map((x) => {
          const dt = x.release_date || x.first_air_date || '';
          const poster = x.poster_path ? `https://image.tmdb.org/t/p/w780${x.poster_path}` : '';
          const backdrop = x.backdrop_path ? `https://image.tmdb.org/t/p/original${x.backdrop_path}` : poster;
          return {
            provider: 'TMDB',
            external_id: String(x.id),
            title: x.title || x.name || query,
            year: dt.length >= 4 ? Number(dt.slice(0, 4)) : undefined,
            media_type: x.media_type === 'tv' || mediaType === 'episode' ? 'episode' : 'movie',
            overview: x.overview || '',
            poster_url: poster,
            backdrop_url: backdrop,
            genres: 'TMDB',
            rating: x.vote_average ? Number(x.vote_average.toFixed(1)) : undefined,
          };
        });
      })().catch(() => []),
    );
  }

  if (enabled.has('cinemeta')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const kind = mediaType === 'episode' || mediaType === 'series' ? 'series' : 'movie';
        const url = `https://v3-cinemeta.strem.io/catalog/${kind}/top/search=${encodeURIComponent(query)}.json`;
        const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          metas?: Array<{
            id: string;
            name: string;
            poster?: string;
            background?: string;
            description?: string;
            releaseInfo?: string;
            genres?: string[];
            imdbRating?: string;
          }>;
        };
        return (data.metas || []).slice(0, 5).map((m) => ({
          provider: 'Cinemeta (Free)',
          external_id: m.id,
          title: m.name,
          year: m.releaseInfo ? Number(m.releaseInfo.split('–')[0]) || undefined : undefined,
          media_type: kind === 'series' ? 'episode' : 'movie',
          overview: m.description || '',
          poster_url: m.poster || '',
          backdrop_url: m.background || m.poster || '',
          genres: (m.genres || []).join(' · ') || 'Feature',
          rating: m.imdbRating ? Number(m.imdbRating) || undefined : undefined,
        }));
      })().catch(() => []),
    );
  }

  if (enabled.has('tvmaze')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const url = `https://api.tvmaze.com/search/shows?q=${encodeURIComponent(query)}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as Array<{
          show: {
            id: number;
            name: string;
            premiered?: string;
            genres?: string[];
            summary?: string;
            rating?: { average?: number };
            image?: { original?: string; medium?: string };
          };
        }>;
        return data.slice(0, 5).map(({ show }) => ({
          provider: 'TVmaze (Free)',
          external_id: String(show.id),
          title: show.name,
          year: show.premiered ? Number(show.premiered.slice(0, 4)) || undefined : undefined,
          media_type: 'episode',
          overview: (show.summary || '').replace(/<[^>]+>/g, '').trim(),
          poster_url: show.image?.original || show.image?.medium || '',
          backdrop_url: show.image?.original || show.image?.medium || '',
          genres: (show.genres || []).join(' · ') || 'Series',
          rating: show.rating?.average || undefined,
        }));
      })().catch(() => []),
    );
  }

  if (enabled.has('itunes')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const isShow = mediaType === 'episode' || mediaType === 'series';
        const url = `https://itunes.apple.com/search?term=${encodeURIComponent(query)}&media=${isShow ? 'tvShow' : 'movie'}&entity=${isShow ? 'tvSeason' : 'movie'}&limit=5`;
        const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          results?: Array<{
            trackId?: number;
            collectionId?: number;
            trackName?: string;
            collectionName?: string;
            artworkUrl100?: string;
            releaseDate?: string;
            primaryGenreName?: string;
            longDescription?: string;
            shortDescription?: string;
          }>;
        };
        return (data.results || []).map((x) => {
          const art = x.artworkUrl100 || '';
          return {
            provider: 'Apple iTunes (Free)',
            external_id: String(x.trackId || x.collectionId || ''),
            title: x.trackName || x.collectionName || query,
            year: x.releaseDate ? Number(x.releaseDate.slice(0, 4)) || undefined : undefined,
            media_type: isShow ? 'episode' : 'movie',
            overview: x.longDescription || x.shortDescription || '',
            poster_url: art.replace('100x100bb', '900x1350bb'),
            backdrop_url: art.replace('100x100bb', '1600x900bb'),
            genres: x.primaryGenreName || 'Cinema',
          };
        });
      })().catch(() => []),
    );
  }

  if (enabled.has('jikan')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const url = `https://api.jikan.moe/v4/anime?limit=4&q=${encodeURIComponent(query)}`;
        const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          data?: Array<{
            mal_id: number;
            title: string;
            synopsis?: string;
            score?: number;
            year?: number;
            images?: { jpg?: { large_image_url?: string } };
            genres?: Array<{ name: string }>;
          }>;
        };
        return (data.data || []).map((a) => ({
          provider: 'Jikan Anime (Free)',
          external_id: String(a.mal_id),
          title: a.title,
          year: a.year || undefined,
          media_type: 'episode',
          overview: a.synopsis || '',
          poster_url: a.images?.jpg?.large_image_url || '',
          backdrop_url: a.images?.jpg?.large_image_url || '',
          genres: (a.genres || []).map((g) => g.name).join(' · ') || 'Anime',
          rating: a.score || undefined,
        }));
      })().catch(() => []),
    );
  }

  if (enabled.has('wikipedia')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const slug = encodeURIComponent(query.trim().replace(/\s+/g, '_'));
        const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`;
        const r = await fetch(url, {
          headers: { 'User-Agent': 'KinoMediaServer/1.0' },
          signal: AbortSignal.timeout(6000),
        });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          pageid?: number;
          title?: string;
          extract?: string;
          thumbnail?: { source?: string };
          originalimage?: { source?: string };
        };
        if (!data.title || !data.extract) return [];
        const img = data.originalimage?.source || data.thumbnail?.source || '';
        return [
          {
            provider: 'Wikipedia (Free)',
            external_id: String(data.pageid || slug),
            title: data.title,
            media_type: 'movie',
            overview: data.extract,
            poster_url: img,
            backdrop_url: img,
            genres: 'Editorial',
          },
        ];
      })().catch(() => []),
    );
  }

  if (enabled.has('archive')) {
    tasks.push(
      (async (): Promise<MetadataSearchResult[]> => {
        const url = `https://archive.org/advancedsearch.php?q=${encodeURIComponent(
          `title:(${query}) AND mediatype:(movies)`,
        )}&fl[]=identifier,title,description,year&rows=3&page=1&output=json`;
        const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
        if (!r.ok) return [];
        const data = (await r.json()) as {
          response?: {
            docs?: Array<{
              identifier: string;
              title?: string;
              description?: string | string[];
              year?: string | number;
            }>;
          };
        };
        return (data.response?.docs || []).map((d) => {
          const desc = Array.isArray(d.description) ? d.description[0] : d.description || '';
          const thumb = `https://archive.org/services/img/${d.identifier}`;
          return {
            provider: 'Internet Archive (Free)',
            external_id: d.identifier,
            title: d.title || query,
            year: d.year ? Number(d.year) || undefined : undefined,
            media_type: 'movie',
            overview: String(desc).replace(/<[^>]+>/g, '').slice(0, 420),
            poster_url: thumb,
            backdrop_url: thumb,
            genres: 'Archive Cinema',
          };
        });
      })().catch(() => []),
    );
  }

  const settled = await Promise.allSettled(tasks);
  const out: MetadataSearchResult[] = [];
  for (const item of settled) {
    if (item.status === 'fulfilled') {
      out.push(...item.value);
    }
  }
  return out;
}

interface TVMazeRawShow {
  id: number;
  url?: string;
  name: string;
  type?: string;
  language?: string;
  genres?: string[];
  status?: string;
  runtime?: number;
  averageRuntime?: number;
  premiered?: string;
  ended?: string;
  officialSite?: string;
  rating?: { average?: number | null };
  weight?: number;
  network?: { name?: string } | null;
  webChannel?: { name?: string } | null;
  image?: { medium?: string; original?: string } | null;
  summary?: string | null;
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

interface TVMazeDiscoveryCache {
  fetched_at: number;
  recent: TVMazeDiscoverItem[];
  top_rated: TVMazeDiscoverItem[];
  top_trending: TVMazeDiscoverItem[];
}

let tvmazeHomeCache: TVMazeDiscoveryCache | null = null;
const tvmazeDetailCache = new Map<number, { fetched_at: number; payload: unknown }>();

function mapTVMazeShow(s: TVMazeRawShow): TVMazeDiscoverItem {
  const cleanSummary = (s.summary || '').replace(/<[^>]+>/g, '').trim();
  const poster = s.image?.original || s.image?.medium || '';
  return {
    id: `tvmaze-${s.id}`,
    tvmaze_id: s.id,
    title: s.name,
    overview: cleanSummary || 'Acclaimed series indexed live from TVmaze.',
    year: s.premiered ? Number(s.premiered.slice(0, 4)) || undefined : undefined,
    premiered: s.premiered || undefined,
    rating: typeof s.rating?.average === 'number' ? s.rating.average : undefined,
    weight: s.weight || 0,
    status: s.status || 'Series',
    runtime: s.averageRuntime || s.runtime || 45,
    network: s.webChannel?.name || s.network?.name || 'TVmaze',
    genres: (s.genres || []).slice(0, 3).join(' · ') || 'Drama',
    poster_url: poster,
    backdrop_url: poster,
    official_site: s.officialSite || s.url,
  };
}

async function fetchTVMazeHomeDiscovery(): Promise<TVMazeDiscoveryCache> {
  const now = Date.now();
  if (tvmazeHomeCache && now - tvmazeHomeCache.fetched_at < 15 * 60 * 1000) {
    return tvmazeHomeCache;
  }

  const pages = [0, 1, 180, 220, 260, 290, 310, 330, 355];
  const results = await Promise.allSettled(
    pages.map(async (page) => {
      const r = await fetch(`https://api.tvmaze.com/shows?page=${page}`, {
        signal: AbortSignal.timeout(7000),
      });
      if (!r.ok) return [] as TVMazeRawShow[];
      return (await r.json()) as TVMazeRawShow[];
    }),
  );

  const byId = new Map<number, TVMazeRawShow>();
  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const s of res.value) {
      if (s && s.id && s.image?.original && s.type === 'Scripted') {
        byId.set(s.id, s);
      }
    }
  }

  const all = Array.from(byId.values());
  if (all.length === 0 && tvmazeHomeCache) {
    return tvmazeHomeCache;
  }

  const recent = all
    .filter((s) => (s.premiered || '') >= '2024-01-01' && (s.weight || 0) >= 82)
    .sort((a, b) => {
      const scoreA = (a.rating?.average || 6.8) * 10 + (a.weight || 0);
      const scoreB = (b.rating?.average || 6.8) * 10 + (b.weight || 0);
      return scoreB - scoreA;
    })
    .slice(0, 14)
    .map(mapTVMazeShow);

  const topRated = all
    .filter((s) => (s.rating?.average || 0) >= 8.2 && (s.weight || 0) >= 85)
    .sort((a, b) => (b.rating?.average || 0) - (a.rating?.average || 0))
    .slice(0, 14)
    .map(mapTVMazeShow);

  const topTrending = all
    .filter((s) => (s.weight || 0) >= 94 && (s.rating?.average || 0) >= 7.5)
    .sort((a, b) => {
      const recencyBonusA = (a.premiered || '') >= '2020-01-01' || a.status === 'Running' ? 14 : 0;
      const recencyBonusB = (b.premiered || '') >= '2020-01-01' || b.status === 'Running' ? 14 : 0;
      const scoreA = (a.weight || 0) + (a.rating?.average || 0) * 6 + recencyBonusA;
      const scoreB = (b.weight || 0) + (b.rating?.average || 0) * 6 + recencyBonusB;
      return scoreB - scoreA;
    })
    .slice(0, 10)
    .map(mapTVMazeShow);

  tvmazeHomeCache = {
    fetched_at: now,
    recent,
    top_rated: topRated,
    top_trending: topTrending,
  };
  return tvmazeHomeCache;
}

async function startServer() {
  const store = loadStore();
  hwAccelCache = await detectHWAccel();
  await seedRealMediaLibrary(store);

  const app = express();
  app.use(express.json());
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', version: 'v1.0.0' });
  });

  app.get('/api/auth/status', (_req, res) => {
    const s = loadStore();
    const admins = s.users.filter((u) => u.role === 'admin').length;
    res.json({
      needs_setup: admins === 0,
      profiles: s.users.map(({ password_hash: _ph, ...safe }) => safe),
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    const s = loadStore();
    if (s.users.some((u) => u.role === 'admin')) {
      res.status(409).json({ error: 'administrator already configured' });
      return;
    }
    const username = String(req.body?.username || 'admin').trim().toLowerCase();
    const displayName = String(req.body?.display_name || 'Admin').trim();
    const password = String(req.body?.password || '');
    if (password.length < 4) {
      res.status(400).json({ error: 'password must be at least 4 characters' });
      return;
    }
    const user: UserRecord = {
      id: crypto.randomUUID(),
      username,
      display_name: displayName,
      role: 'admin',
      password_hash: hashPassword(password),
      avatar_color: '#f59e0b',
      created_at: Math.floor(Date.now() / 1000),
    };
    s.users.push(user);
    saveStore(s);

    const token = signToken({
      sub: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
    });
    const { password_hash: _ph, ...safeUser } = user;
    res.status(201).json({ token, user: safeUser });
  });

  app.get('/api/catalog', (_req, res) => {
    const s = loadStore();
    res.json(
      s.media.map((m) => ({
        ...m,
        progress_sec: 0,
        completed: false,
      })),
    );
  });

  app.get('/api/discover/tvmaze', async (_req, res) => {
    try {
      const feed = await fetchTVMazeHomeDiscovery();
      res.json({
        source: 'tvmaze',
        ...feed,
      });
    } catch {
      res.json({
        source: 'tvmaze',
        fetched_at: Date.now(),
        recent: [],
        top_rated: [],
        top_trending: [],
      });
    }
  });

  app.get('/api/discover/tvmaze/:id', async (req, res) => {
    const rawId = String(req.params.id || '').trim();
    if (!/^\d+$/.test(rawId)) {
      res.status(400).json({ error: 'invalid show id' });
      return;
    }
    const showId = Number(rawId);
    const cached = tvmazeDetailCache.get(showId);
    if (cached && Date.now() - cached.fetched_at < 30 * 60 * 1000) {
      res.json(cached.payload);
      return;
    }
    try {
      const r = await fetch(
        `https://api.tvmaze.com/shows/${showId}?embed[]=episodes&embed[]=cast`,
        { signal: AbortSignal.timeout(7500) },
      );
      if (!r.ok) {
        res.status(404).json({ error: 'show not found on TVmaze' });
        return;
      }
      const data = (await r.json()) as TVMazeRawShow & {
        _embedded?: {
          episodes?: Array<{
            id: number;
            name: string;
            season: number;
            number: number;
            airdate?: string;
            runtime?: number;
            rating?: { average?: number | null };
            image?: { medium?: string; original?: string } | null;
            summary?: string | null;
          }>;
          cast?: Array<{
            person?: { id: number; name: string; image?: { medium?: string } | null };
            character?: { name: string };
          }>;
        };
      };
      const payload = {
        show: mapTVMazeShow(data),
        episodes: (data._embedded?.episodes || []).map((ep) => ({
          id: ep.id,
          name: ep.name,
          season: ep.season,
          number: ep.number,
          airdate: ep.airdate || '',
          runtime: ep.runtime || data.runtime || 45,
          rating: typeof ep.rating?.average === 'number' ? ep.rating.average : undefined,
          image: ep.image?.original || ep.image?.medium || '',
          summary: (ep.summary || '').replace(/<[^>]+>/g, '').trim(),
        })),
        cast: (data._embedded?.cast || []).slice(0, 10).map((c) => ({
          id: c.person?.id || 0,
          name: c.person?.name || '',
          character: c.character?.name || '',
          image: c.person?.image?.medium || '',
        })),
      };
      tvmazeDetailCache.set(showId, { fetched_at: Date.now(), payload });
      res.json(payload);
    } catch {
      res.status(502).json({ error: 'Unable to reach TVmaze right now' });
    }
  });

  app.post('/api/auth/register', (req, res) => {
    const s = loadStore();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const displayName = String(req.body?.display_name || '').trim();
    const password = String(req.body?.password || '');
    const avatarColor = String(req.body?.avatar_color || '#e11d48');
    if (!username || !displayName || password.length < 4) {
      res.status(400).json({ error: 'username, display name, and password (min 4 chars) are required' });
      return;
    }
    if (s.users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'username is already taken' });
      return;
    }
    const user: UserRecord = {
      id: crypto.randomUUID(),
      username,
      display_name: displayName,
      role: 'member',
      password_hash: hashPassword(password),
      avatar_color: avatarColor,
      created_at: Math.floor(Date.now() / 1000),
    };
    s.users.push(user);
    saveStore(s);

    const token = signToken({
      sub: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
    });
    const { password_hash: _ph, ...safeUser } = user;
    res.status(201).json({ token, user: safeUser });
  });

  app.post('/api/auth/login', (req, res) => {
    const s = loadStore();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const user = s.users.find((u) => u.username === username);
    if (!user) {
      res.status(401).json({ error: 'invalid credentials' });
      return;
    }
    const envPass = process.env.KINO_ADMIN_PASSWORD;
    const ok = user.role === 'admin' && envPass ? password === envPass : verifyPassword(password, user.password_hash);
    if (!ok) {
      res.status(401).json({ error: 'invalid credentials' });
      return;
    }
    const token = signToken({
      sub: user.id,
      username: user.username,
      display_name: user.display_name,
      role: user.role,
    });
    const { password_hash: _ph, ...safeUser } = user;
    res.json({ token, user: safeUser });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const user = s.users.find((u) => u.id === req.claims!.sub);
    if (!user) {
      res.status(404).json({ error: 'user not found' });
      return;
    }
    const { password_hash: _ph, ...safe } = user;
    res.json(safe);
  });

  app.post('/api/auth/users', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const s = loadStore();
    const username = String(req.body?.username || '').trim().toLowerCase();
    const displayName = String(req.body?.display_name || '').trim();
    const password = String(req.body?.password || '');
    const role = ['admin', 'member', 'guest'].includes(req.body?.role) ? req.body.role : 'member';
    const avatarColor = String(req.body?.avatar_color || '#38bdf8');
    if (!username || !displayName || password.length < 4) {
      res.status(400).json({ error: 'username, display_name, and password (>= 4 chars) required' });
      return;
    }
    if (s.users.some((u) => u.username === username)) {
      res.status(409).json({ error: 'username already exists' });
      return;
    }
    const user: UserRecord = {
      id: crypto.randomUUID(),
      username,
      display_name: displayName,
      role,
      password_hash: hashPassword(password),
      avatar_color: avatarColor,
      created_at: Math.floor(Date.now() / 1000),
    };
    s.users.push(user);
    saveStore(s);
    const { password_hash: _ph, ...safe } = user;
    res.status(201).json(safe);
  });

  app.get('/api/users', requireAuth, requireAdmin, (_req, res) => {
    const s = loadStore();
    res.json(s.users.map(({ password_hash: _ph, ...safe }) => safe));
  });

  app.patch('/api/users/:id/role', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    const s = loadStore();
    const role = req.body?.role;
    if (!['admin', 'member', 'guest'].includes(role)) {
      res.status(400).json({ error: 'invalid role' });
      return;
    }
    const u = s.users.find((x) => x.id === req.params.id);
    if (!u) {
      res.status(404).json({ error: 'user not found' });
      return;
    }
    u.role = role;
    saveStore(s);
    res.json({ updated: true });
  });

  app.delete('/api/users/:id', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
    if (req.claims!.sub === req.params.id) {
      res.status(400).json({ error: 'cannot delete your active account' });
      return;
    }
    const s = loadStore();
    s.users = s.users.filter((u) => u.id !== req.params.id);
    saveStore(s);
    res.json({ deleted: true });
  });

  app.get('/api/media', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const uid = req.claims!.sub;
    const enriched = s.media.map((m) => {
      const p = s.progress.find((wp) => wp.user_id === uid && wp.media_id === m.id);
      return {
        ...m,
        progress_sec: p?.position_sec || 0,
        completed: p?.completed || false,
      };
    });
    res.json(enriched);
  });

  app.get('/api/watchlist', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const ids = s.watchlist.filter((w) => w.user_id === req.claims!.sub).map((w) => w.media_id);
    res.json(ids);
  });

  app.post('/api/watchlist/:id', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const uid = req.claims!.sub;
    const mid = String(req.params.id);
    const idx = s.watchlist.findIndex((w) => w.user_id === uid && w.media_id === mid);
    let inWatchlist = false;
    if (idx >= 0) {
      s.watchlist.splice(idx, 1);
    } else {
      s.watchlist.push({ user_id: uid, media_id: mid, added_at: Math.floor(Date.now() / 1000) });
      inWatchlist = true;
    }
    saveStore(s);
    res.json({ in_watchlist: inWatchlist });
  });

  app.get('/api/libraries', requireAuth, (_req, res) => {
    const s = loadStore();
    const libs = s.libraries.map((l) => ({
      ...l,
      item_count: s.media.filter((m) => m.library_id === l.id).length,
    }));
    res.json(libs);
  });

  app.post('/api/libraries', requireAuth, requireAdmin, async (req, res) => {
    const s = loadStore();
    const rawPath = String(req.body?.path || '').trim();
    const resolved = path.resolve(rawPath);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      res.status(400).json({ error: 'directory does not exist on server' });
      return;
    }
    const lib: LibraryRecord = {
      id: crypto.randomUUID(),
      name: String(req.body?.name || path.basename(resolved)),
      path: resolved,
      media_type: ['movies', 'shows', 'mixed'].includes(req.body?.media_type) ? req.body.media_type : 'mixed',
      last_scanned: 0,
      created_at: Math.floor(Date.now() / 1000),
    };
    s.libraries.push(lib);
    saveStore(s);
    const indexed = await scanDirectoryIntoStore(s, lib);
    res.status(201).json({ ...lib, item_count: indexed });
  });

  app.delete('/api/libraries/:id', requireAuth, requireAdmin, (req, res) => {
    const s = loadStore();
    s.libraries = s.libraries.filter((l) => l.id !== req.params.id);
    s.media = s.media.filter((m) => m.library_id !== req.params.id);
    saveStore(s);
    res.json({ deleted: true });
  });

  app.post('/api/libraries/scan', requireAuth, requireAdmin, async (_req, res) => {
    const s = loadStore();
    let total = 0;
    for (const lib of s.libraries) {
      total += await scanDirectoryIntoStore(s, lib);
    }
    res.json({ indexed: total });
  });

  app.post('/api/playback/negotiate', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const item = s.media.find((m) => m.id === req.body?.media_id);
    if (!item) {
      res.status(404).json({ error: 'media item not found' });
      return;
    }
    const caps = req.body?.capabilities || {};
    const decision = decidePlayback(item, caps);
    const sessionId = crypto.randomUUID();
    const subs = s.subtitles
      .filter((sub) => sub.media_id === item.id)
      .map((sub) => ({
        id: sub.id,
        language: sub.language,
        label: sub.label,
        url: `/api/subtitles/${item.id}/${sub.id}.vtt`,
      }));

    let streamUrl = `/api/stream/${item.id}?session=${sessionId}`;
    let mimeType = item.container === 'webm' ? 'video/webm' : 'video/mp4';
    if (decision.play_mode === 'direct_stream') {
      streamUrl = `/api/remux/${item.id}?session=${sessionId}`;
      mimeType = 'video/mp4';
    } else if (decision.play_mode === 'transcode') {
      streamUrl = `/api/hls/${item.id}/${sessionId}/index.m3u8?quality=${decision.target_quality}`;
      mimeType = 'application/vnd.apple.mpegurl';
    }

    activeStreams.set(sessionId, {
      id: sessionId,
      user_id: req.claims!.sub,
      username: req.claims!.username,
      media_id: item.id,
      media_title: item.title,
      play_mode: decision.play_mode,
      quality: decision.target_quality,
      client_ip: req.ip || '127.0.0.1',
      started_at: Math.floor(Date.now() / 1000),
      last_ping: Math.floor(Date.now() / 1000),
    });

    res.json({
      session_id: sessionId,
      play_mode: decision.play_mode,
      stream_url: streamUrl,
      mime_type: mimeType,
      reason: decision.reason,
      hw_accel: hwAccelCache,
      subtitles: subs,
      container: item.container,
      video_codec: item.video_codec,
      audio_codec: item.audio_codec,
      target_quality: decision.target_quality,
    });
  });

  // Direct Play: HTTP 206 Partial Content byte-range streaming
  app.get('/api/stream/:id', requireAuth, (req, res) => {
    const s = loadStore();
    const item = s.media.find((m) => m.id === req.params.id);
    if (!item || !fs.existsSync(item.file_path)) {
      res.status(404).end();
      return;
    }
    const stat = fs.statSync(item.file_path);
    const fileSize = stat.size;
    const range = req.headers.range;
    const contentType = item.container === 'webm' ? 'video/webm' : 'video/mp4';

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Kino-Play-Mode', 'direct_play');

    if (range) {
      const parts = range.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : fileSize - 1;
      if (Number.isNaN(start) || start >= fileSize || end >= fileSize) {
        res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
      res.setHeader('Content-Length', String(end - start + 1));
      res.setHeader('Content-Type', contentType);
      fs.createReadStream(item.file_path, { start, end }).pipe(res);
      return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(fileSize));
    res.setHeader('Content-Type', contentType);
    fs.createReadStream(item.file_path).pipe(res);
  });

  // Direct Stream: on-the-fly -c copy remux to fragmented MP4
  app.get('/api/remux/:id', requireAuth, (req, res) => {
    const s = loadStore();
    const item = s.media.find((m) => m.id === req.params.id);
    if (!item || !fs.existsSync(item.file_path)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Kino-Play-Mode', 'direct_stream');

    const ff = spawn('ffmpeg', [
      '-hide_banner',
      '-loglevel',
      'error',
      '-i',
      item.file_path,
      '-c:v',
      'copy',
      '-c:a',
      'copy',
      '-movflags',
      'frag_keyframe+empty_moov+default_base_moof',
      '-f',
      'mp4',
      'pipe:1',
    ]);
    ff.stdout.pipe(res);
    req.on('close', () => {
      ff.kill('SIGKILL');
    });
  });

  // Adaptive HLS Transcode
  app.get('/api/hls/:id/:session/index.m3u8', requireAuth, async (req, res) => {
    const sessionId = String(req.params.session);
    if (!/^[a-zA-Z0-9_-]+$/.test(sessionId)) {
      res.status(400).end();
      return;
    }
    const s = loadStore();
    const item = s.media.find((m) => m.id === req.params.id);
    if (!item || !fs.existsSync(item.file_path)) {
      res.status(404).end();
      return;
    }

    let sess = transcodeSessions.get(sessionId);
    if (!sess) {
      const sessDir = path.resolve(TRANSCODE_DIR, sessionId);
      fs.mkdirSync(sessDir, { recursive: true });
      const quality = String(req.query.quality || '720p');
      const height = quality === '480p' ? 480 : quality === '1080p' ? 1080 : 720;
      const bitrate = quality === '480p' ? '1200k' : quality === '1080p' ? '5000k' : '2500k';

      const proc = spawn('ffmpeg', [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-i',
        item.file_path,
        '-vf',
        `scale=-2:'min(${height},ih)'`,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-pix_fmt',
        'yuv420p',
        '-b:v',
        bitrate,
        '-c:a',
        'aac',
        '-ac',
        '2',
        '-b:a',
        '160k',
        '-f',
        'hls',
        '-hls_time',
        '3',
        '-hls_list_size',
        '0',
        '-hls_playlist_type',
        'event',
        '-hls_segment_filename',
        path.join(sessDir, 'seg_%05d.ts'),
        path.join(sessDir, 'index.m3u8'),
      ]);
      sess = { dir: sessDir, proc, lastAccess: Date.now() };
      transcodeSessions.set(sessionId, sess);
    } else {
      sess.lastAccess = Date.now();
    }

    const playlistPath = path.join(sess.dir, 'index.m3u8');
    const deadline = Date.now() + 10000;
    while (!fs.existsSync(playlistPath) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!fs.existsSync(playlistPath)) {
      res.status(503).json({ error: 'transcode playlist not ready' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Kino-Play-Mode', 'transcode');
    res.send(fs.readFileSync(playlistPath));
  });

  app.get('/api/hls/:id/:session/:segment', requireAuth, (req, res) => {
    const sessionId = String(req.params.session);
    const segment = String(req.params.segment);
    if (!/^[a-zA-Z0-9_-]+$/.test(sessionId) || !/^[a-zA-Z0-9_.-]+$/.test(segment)) {
      res.status(400).end();
      return;
    }
    const sess = transcodeSessions.get(sessionId);
    if (!sess) {
      res.status(404).end();
      return;
    }
    sess.lastAccess = Date.now();
    const resolved = path.resolve(sess.dir, segment);
    if (!resolved.startsWith(sess.dir + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).end();
      return;
    }
    res.setHeader('Content-Type', 'video/mp2t');
    res.sendFile(resolved);
  });

  // On-the-fly .srt -> .vtt subtitle conversion
  app.get('/api/subtitles/:mediaId/:subId', requireAuth, (req, res) => {
    const s = loadStore();
    const cleanSubId = String(req.params.subId).replace(/\.vtt$/i, '');
    const sub = s.subtitles.find((x) => x.id === cleanSubId && x.media_id === req.params.mediaId);
    if (!sub || !fs.existsSync(sub.file_path)) {
      res.status(404).end();
      return;
    }
    const raw = fs.readFileSync(sub.file_path, 'utf8');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    if (sub.format === 'vtt') {
      res.send(raw);
      return;
    }
    const vtt = 'WEBVTT\n\n' + raw.replace(/\r/g, '').replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    res.send(vtt);
  });

  app.post('/api/progress', requireAuth, (req: AuthedRequest, res) => {
    const s = loadStore();
    const uid = req.claims!.sub;
    const mediaId = String(req.body?.media_id || '');
    const pos = Number(req.body?.position_sec || 0);
    const dur = Number(req.body?.duration_sec || 0);
    const sessionId = String(req.body?.session_id || '');
    const stopped = Boolean(req.body?.stopped);

    const completed = dur > 0 && pos / dur >= 0.92;
    const existing = s.progress.find((p) => p.user_id === uid && p.media_id === mediaId);
    if (existing) {
      existing.position_sec = pos;
      existing.duration_sec = dur;
      existing.completed = completed;
      existing.updated_at = Math.floor(Date.now() / 1000);
    } else {
      s.progress.push({
        user_id: uid,
        media_id: mediaId,
        position_sec: pos,
        duration_sec: dur,
        completed,
        updated_at: Math.floor(Date.now() / 1000),
      });
    }
    saveStore(s);

    if (sessionId) {
      if (stopped) {
        activeStreams.delete(sessionId);
      } else {
        const st = activeStreams.get(sessionId);
        if (st) st.last_ping = Math.floor(Date.now() / 1000);
      }
    }
    res.json({ saved: true });
  });

  app.get('/api/system/status', requireAuth, (_req, res) => {
    const s = loadStore();
    const now = Math.floor(Date.now() / 1000);
    for (const [id, st] of activeStreams.entries()) {
      if (now - st.last_ping > 45) activeStreams.delete(id);
    }
    res.json({
      running: true,
      version: 'v1.0.0',
      uptime_sec: Math.floor((Date.now() - startedAt) / 1000),
      memory_mb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
      cpu_cores: os.cpus().length,
      hw_accel: hwAccelCache,
      local_url: `http://localhost:${PORT}`,
      library_count: s.libraries.length,
      media_count: s.media.length,
      active_streams: Array.from(activeStreams.values()),
      tunnel: s.tunnel,
      daemon: {
        installed: false,
        running: true,
        manager: os.platform() === 'darwin' ? 'launchd' : os.platform() === 'win32' ? 'schtasks' : 'systemd',
        unit_path: os.platform() === 'darwin' ? '~/Library/LaunchAgents/dev.kino.server.plist' : '/etc/systemd/system/kino.service',
      },
    });
  });

  app.post('/api/tunnel/enable', requireAuth, requireAdmin, async (req, res) => {
    const s = loadStore();
    const token = String(req.body?.token || process.env.KINO_TUNNEL_TOKEN || '').trim();
    try {
      await execFileAsync('which', ['cloudflared']);
    } catch {
      s.tunnel = {
        enabled: false,
        connected: false,
        mode: 'inactive',
        public_url: '',
        pid: 0,
        last_error: 'cloudflared binary not installed in this container',
      };
      saveStore(s);
      res.status(400).json({ error: 'cloudflared binary is not installed in this environment' });
      return;
    }

    if (!tunnelProc) {
      const args = token
        ? ['tunnel', '--no-autoupdate', 'run', '--token', token]
        : ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`];
      tunnelProc = spawn('cloudflared', args);
      s.tunnel = {
        enabled: true,
        connected: Boolean(token),
        mode: token ? 'named' : 'quick',
        public_url: token ? 'Configured via Cloudflare Zero Trust' : '',
        pid: tunnelProc.pid || 0,
      };
      tunnelProc.stderr?.on('data', (chunk: Buffer) => {
        const match = chunk.toString().match(/https:\/\/[a-zA-Z0-9-]+\.trycloudflare\.com/);
        if (match) {
          const latest = loadStore();
          latest.tunnel.public_url = match[0];
          latest.tunnel.connected = true;
          saveStore(latest);
        }
      });
      tunnelProc.on('exit', () => {
        tunnelProc = null;
        const latest = loadStore();
        latest.tunnel.enabled = false;
        latest.tunnel.connected = false;
        latest.tunnel.pid = 0;
        saveStore(latest);
      });
      saveStore(s);
    }
    res.json(s.tunnel);
  });

  app.post('/api/tunnel/disable', requireAuth, requireAdmin, (_req, res) => {
    const s = loadStore();
    if (tunnelProc) {
      tunnelProc.kill();
      tunnelProc = null;
    }
    s.tunnel = {
      enabled: false,
      connected: false,
      mode: 'inactive',
      public_url: '',
      pid: 0,
    };
    saveStore(s);
    res.json(s.tunnel);
  });

  app.get('/api/system/update', requireAuth, requireAdmin, (_req, res) => {
    res.json({
      current_version: 'v1.0.0',
      latest_version: 'v1.0.0',
      update_available: false,
      release_url: 'https://github.com/alyoxx/kino/releases/latest',
    });
  });

  app.delete('/api/streams/:id', requireAuth, requireAdmin, (req, res) => {
    activeStreams.delete(String(req.params.id));
    res.json({ terminated: true });
  });

  app.get('/api/settings/metadata', requireAuth, requireAdmin, (_req, res) => {
    const s = loadStore();
    const key = s.metadata_settings.tmdb_key || '';
    res.json({
      tmdb_configured: key.length > 0,
      tmdb_masked: key.length > 4 ? `••••${key.slice(-4)}` : key ? '••••' : '',
      enabled_sources: s.metadata_settings.enabled_sources,
      preferred_lang: s.metadata_settings.preferred_lang,
    });
  });

  app.post('/api/settings/metadata', requireAuth, requireAdmin, (req, res) => {
    const s = loadStore();
    if (typeof req.body?.tmdb_key === 'string') {
      s.metadata_settings.tmdb_key = req.body.tmdb_key.trim();
    }
    if (Array.isArray(req.body?.enabled_sources)) {
      s.metadata_settings.enabled_sources = req.body.enabled_sources.filter((x: unknown) => typeof x === 'string');
    }
    if (typeof req.body?.preferred_lang === 'string' && req.body.preferred_lang.trim()) {
      s.metadata_settings.preferred_lang = req.body.preferred_lang.trim();
    }
    saveStore(s);
    const key = s.metadata_settings.tmdb_key || '';
    res.json({
      tmdb_configured: key.length > 0,
      tmdb_masked: key.length > 4 ? `••••${key.slice(-4)}` : key ? '••••' : '',
      enabled_sources: s.metadata_settings.enabled_sources,
      preferred_lang: s.metadata_settings.preferred_lang,
    });
  });

  app.post('/api/settings/tmdb/verify', requireAuth, requireAdmin, async (req, res) => {
    const s = loadStore();
    const key = String(req.body?.tmdb_key || s.metadata_settings.tmdb_key || '').trim();
    if (!key) {
      res.status(400).json({ error: 'Please enter a TMDB API key or Read Access Token' });
      return;
    }
    try {
      const headers: Record<string, string> = {};
      let url = 'https://api.themoviedb.org/3/configuration';
      if (key.startsWith('eyJ')) {
        headers.Authorization = `Bearer ${key}`;
      } else {
        url += `?api_key=${encodeURIComponent(key)}`;
      }
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!r.ok) {
        res.status(400).json({ error: `TMDB returned HTTP ${r.status}` });
        return;
      }
      res.json({ valid: true });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Unable to reach TMDB' });
    }
  });

  app.post('/api/metadata/search', requireAuth, requireAdmin, async (req, res) => {
    const s = loadStore();
    const query = String(req.body?.query || '').trim();
    const mediaType = String(req.body?.media_type || '');
    if (!query) {
      res.status(400).json({ error: 'query is required' });
      return;
    }
    const results = await searchAllMetadataProviders(query, mediaType, s.metadata_settings);
    res.json(results);
  });

  app.post('/api/metadata/apply', requireAuth, requireAdmin, (req, res) => {
    const s = loadStore();
    const mediaId = String(req.body?.media_id || '');
    const item = s.media.find((m) => m.id === mediaId);
    if (!item) {
      res.status(404).json({ error: 'media item not found' });
      return;
    }
    if (typeof req.body?.title === 'string' && req.body.title.trim()) item.title = req.body.title.trim();
    if (typeof req.body?.overview === 'string') item.overview = req.body.overview;
    if (typeof req.body?.poster_url === 'string' && req.body.poster_url) item.poster_url = req.body.poster_url;
    if (typeof req.body?.backdrop_url === 'string' && req.body.backdrop_url) item.backdrop_url = req.body.backdrop_url;
    if (typeof req.body?.genres === 'string' && req.body.genres) item.genres = req.body.genres;
    if (typeof req.body?.year === 'number' && req.body.year > 1900) item.year = req.body.year;
    saveStore(s);
    res.json(item);
  });

  // Vite dev middleware or static dist serving
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kino server listening on http://localhost:${PORT} (hwaccel: ${hwAccelCache})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Kino server:', err);
  process.exit(1);
});
