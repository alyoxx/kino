package db

import (
	"database/sql"
	"errors"
	"time"

	_ "modernc.org/sqlite"
)

type Store struct {
	db *sql.DB
}

type User struct {
	ID           string `json:"id"`
	Username     string `json:"username"`
	DisplayName  string `json:"display_name"`
	Role         string `json:"role"`
	PasswordHash string `json:"-"`
	AvatarColor  string `json:"avatar_color"`
	CreatedAt    int64  `json:"created_at"`
}

type Library struct {
	ID          string `json:"id"`
	Name        string `json:"name"`
	Path        string `json:"path"`
	MediaType   string `json:"media_type"`
	LastScanned int64  `json:"last_scanned"`
	CreatedAt   int64  `json:"created_at"`
	ItemCount   int    `json:"item_count"`
}

type MediaItem struct {
	ID            string  `json:"id"`
	LibraryID     string  `json:"library_id"`
	FilePath      string  `json:"file_path"`
	Title         string  `json:"title"`
	OriginalTitle string  `json:"original_title"`
	Overview      string  `json:"overview"`
	MediaType     string  `json:"media_type"`
	SeriesName    string  `json:"series_name,omitempty"`
	SeasonNumber  int     `json:"season_number,omitempty"`
	EpisodeNumber int     `json:"episode_number,omitempty"`
	Year          int     `json:"year,omitempty"`
	Container     string  `json:"container"`
	VideoCodec    string  `json:"video_codec"`
	AudioCodec    string  `json:"audio_codec"`
	Width         int     `json:"width"`
	Height        int     `json:"height"`
	Bitrate       int64   `json:"bitrate"`
	Duration      float64 `json:"duration"`
	FileSize      int64   `json:"file_size"`
	PosterURL     string  `json:"poster_url"`
	BackdropURL   string  `json:"backdrop_url"`
	Genres        string  `json:"genres"`
	AddedAt       int64   `json:"added_at"`
	ProgressSec   float64 `json:"progress_sec"`
	Completed     bool    `json:"completed"`
}

type Subtitle struct {
	ID       string `json:"id"`
	MediaID  string `json:"media_id"`
	Language string `json:"language"`
	Label    string `json:"label"`
	Format   string `json:"format"`
	FilePath string `json:"file_path"`
}

type ActiveStream struct {
	ID         string `json:"id"`
	UserID     string `json:"user_id"`
	Username   string `json:"username"`
	MediaID    string `json:"media_id"`
	MediaTitle string `json:"media_title"`
	PlayMode   string `json:"play_mode"`
	Quality    string `json:"quality"`
	ClientIP   string `json:"client_ip"`
	StartedAt  int64  `json:"started_at"`
	LastPing   int64  `json:"last_ping"`
}

func Open(path string) (*Store, error) {
	conn, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	conn.SetMaxOpenConns(1)
	if _, err := conn.Exec(`
		PRAGMA journal_mode = WAL;
		PRAGMA foreign_keys = ON;
		PRAGMA busy_timeout = 5000;
		PRAGMA synchronous = NORMAL;
	`); err != nil {
		_ = conn.Close()
		return nil, err
	}

	s := &Store{db: conn}
	if err := s.migrate(); err != nil {
		_ = conn.Close()
		return nil, err
	}
	return s, nil
}

func (s *Store) Close() error {
	return s.db.Close()
}

func (s *Store) migrate() error {
	schema := `
	CREATE TABLE IF NOT EXISTS users (
		id TEXT PRIMARY KEY,
		username TEXT UNIQUE NOT NULL,
		display_name TEXT NOT NULL,
		role TEXT NOT NULL CHECK(role IN ('admin','member','guest')),
		password_hash TEXT NOT NULL,
		avatar_color TEXT NOT NULL DEFAULT '#f59e0b',
		created_at INTEGER NOT NULL
	);

	CREATE TABLE IF NOT EXISTS libraries (
		id TEXT PRIMARY KEY,
		name TEXT NOT NULL,
		path TEXT UNIQUE NOT NULL,
		media_type TEXT NOT NULL CHECK(media_type IN ('movies','shows','mixed')),
		last_scanned INTEGER NOT NULL DEFAULT 0,
		created_at INTEGER NOT NULL
	);

	CREATE TABLE IF NOT EXISTS media_items (
		id TEXT PRIMARY KEY,
		library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
		file_path TEXT UNIQUE NOT NULL,
		title TEXT NOT NULL,
		original_title TEXT NOT NULL DEFAULT '',
		overview TEXT NOT NULL DEFAULT '',
		media_type TEXT NOT NULL CHECK(media_type IN ('movie','episode')),
		series_name TEXT NOT NULL DEFAULT '',
		season_number INTEGER NOT NULL DEFAULT 0,
		episode_number INTEGER NOT NULL DEFAULT 0,
		year INTEGER NOT NULL DEFAULT 0,
		container TEXT NOT NULL DEFAULT '',
		video_codec TEXT NOT NULL DEFAULT '',
		audio_codec TEXT NOT NULL DEFAULT '',
		width INTEGER NOT NULL DEFAULT 0,
		height INTEGER NOT NULL DEFAULT 0,
		bitrate INTEGER NOT NULL DEFAULT 0,
		duration REAL NOT NULL DEFAULT 0,
		file_size INTEGER NOT NULL DEFAULT 0,
		poster_url TEXT NOT NULL DEFAULT '',
		backdrop_url TEXT NOT NULL DEFAULT '',
		genres TEXT NOT NULL DEFAULT '',
		added_at INTEGER NOT NULL
	);

	CREATE INDEX IF NOT EXISTS idx_media_library ON media_items(library_id);
	CREATE INDEX IF NOT EXISTS idx_media_type ON media_items(media_type);
	CREATE INDEX IF NOT EXISTS idx_media_added ON media_items(added_at DESC);

	CREATE TABLE IF NOT EXISTS subtitles (
		id TEXT PRIMARY KEY,
		media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
		language TEXT NOT NULL,
		label TEXT NOT NULL,
		format TEXT NOT NULL,
		file_path TEXT NOT NULL
	);

	CREATE TABLE IF NOT EXISTS watch_progress (
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
		position_sec REAL NOT NULL DEFAULT 0,
		duration_sec REAL NOT NULL DEFAULT 0,
		completed INTEGER NOT NULL DEFAULT 0,
		updated_at INTEGER NOT NULL,
		PRIMARY KEY (user_id, media_id)
	);

	CREATE TABLE IF NOT EXISTS active_streams (
		id TEXT PRIMARY KEY,
		user_id TEXT NOT NULL,
		username TEXT NOT NULL,
		media_id TEXT NOT NULL,
		media_title TEXT NOT NULL,
		play_mode TEXT NOT NULL,
		quality TEXT NOT NULL,
		client_ip TEXT NOT NULL,
		started_at INTEGER NOT NULL,
		last_ping INTEGER NOT NULL
	);

	CREATE TABLE IF NOT EXISTS watchlist (
		user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		media_id TEXT NOT NULL REFERENCES media_items(id) ON DELETE CASCADE,
		added_at INTEGER NOT NULL,
		PRIMARY KEY (user_id, media_id)
	);
	`
	_, err := s.db.Exec(schema)
	return err
}

func (s *Store) CountAdmins() (int, error) {
	var count int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM users WHERE role = 'admin'`).Scan(&count)
	return count, err
}

func (s *Store) CreateUser(u User) error {
	_, err := s.db.Exec(
		`INSERT INTO users (id, username, display_name, role, password_hash, avatar_color, created_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?)`,
		u.ID, u.Username, u.DisplayName, u.Role, u.PasswordHash, u.AvatarColor, u.CreatedAt,
	)
	return err
}

func (s *Store) GetUserByUsername(username string) (*User, error) {
	var u User
	err := s.db.QueryRow(
		`SELECT id, username, display_name, role, password_hash, avatar_color, created_at
		 FROM users WHERE username = ?`,
		username,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.PasswordHash, &u.AvatarColor, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

func (s *Store) GetUserByID(id string) (*User, error) {
	var u User
	err := s.db.QueryRow(
		`SELECT id, username, display_name, role, password_hash, avatar_color, created_at
		 FROM users WHERE id = ?`,
		id,
	).Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.PasswordHash, &u.AvatarColor, &u.CreatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &u, err
}

func (s *Store) ListUsers() ([]User, error) {
	rows, err := s.db.Query(`SELECT id, username, display_name, role, avatar_color, created_at FROM users ORDER BY created_at ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var users []User
	for rows.Next() {
		var u User
		if err := rows.Scan(&u.ID, &u.Username, &u.DisplayName, &u.Role, &u.AvatarColor, &u.CreatedAt); err != nil {
			return nil, err
		}
		users = append(users, u)
	}
	return users, rows.Err()
}

func (s *Store) UpsertLibrary(lib Library) error {
	_, err := s.db.Exec(
		`INSERT INTO libraries (id, name, path, media_type, last_scanned, created_at)
		 VALUES (?, ?, ?, ?, ?, ?)
		 ON CONFLICT(path) DO UPDATE SET name = excluded.name, media_type = excluded.media_type`,
		lib.ID, lib.Name, lib.Path, lib.MediaType, lib.LastScanned, lib.CreatedAt,
	)
	return err
}

func (s *Store) ListLibraries() ([]Library, error) {
	rows, err := s.db.Query(`
		SELECT l.id, l.name, l.path, l.media_type, l.last_scanned, l.created_at, COUNT(m.id)
		FROM libraries l
		LEFT JOIN media_items m ON m.library_id = l.id
		GROUP BY l.id
		ORDER BY l.created_at ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var libs []Library
	for rows.Next() {
		var l Library
		if err := rows.Scan(&l.ID, &l.Name, &l.Path, &l.MediaType, &l.LastScanned, &l.CreatedAt, &l.ItemCount); err != nil {
			return nil, err
		}
		libs = append(libs, l)
	}
	return libs, rows.Err()
}

func (s *Store) DeleteLibrary(id string) error {
	_, err := s.db.Exec(`DELETE FROM libraries WHERE id = ?`, id)
	return err
}

func (s *Store) UpdateLibraryScanned(id string, ts int64) error {
	_, err := s.db.Exec(`UPDATE libraries SET last_scanned = ? WHERE id = ?`, ts, id)
	return err
}

func (s *Store) UpsertMediaItem(item MediaItem) error {
	_, err := s.db.Exec(`
		INSERT INTO media_items (
			id, library_id, file_path, title, original_title, overview, media_type,
			series_name, season_number, episode_number, year, container, video_codec,
			audio_codec, width, height, bitrate, duration, file_size, poster_url,
			backdrop_url, genres, added_at
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(file_path) DO UPDATE SET
			title = excluded.title,
			overview = excluded.overview,
			container = excluded.container,
			video_codec = excluded.video_codec,
			audio_codec = excluded.audio_codec,
			width = excluded.width,
			height = excluded.height,
			bitrate = excluded.bitrate,
			duration = excluded.duration,
			file_size = excluded.file_size,
			poster_url = CASE WHEN media_items.poster_url = '' THEN excluded.poster_url ELSE media_items.poster_url END,
			backdrop_url = CASE WHEN media_items.backdrop_url = '' THEN excluded.backdrop_url ELSE media_items.backdrop_url END
	`,
		item.ID, item.LibraryID, item.FilePath, item.Title, item.OriginalTitle, item.Overview,
		item.MediaType, item.SeriesName, item.SeasonNumber, item.EpisodeNumber, item.Year,
		item.Container, item.VideoCodec, item.AudioCodec, item.Width, item.Height,
		item.Bitrate, item.Duration, item.FileSize, item.PosterURL, item.BackdropURL,
		item.Genres, item.AddedAt,
	)
	return err
}

func (s *Store) ReplaceSubtitles(mediaID string, subs []Subtitle) error {
	tx, err := s.db.Begin()
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := tx.Exec(`DELETE FROM subtitles WHERE media_id = ?`, mediaID); err != nil {
		return err
	}
	for _, sub := range subs {
		if _, err := tx.Exec(
			`INSERT INTO subtitles (id, media_id, language, label, format, file_path) VALUES (?, ?, ?, ?, ?, ?)`,
			sub.ID, mediaID, sub.Language, sub.Label, sub.Format, sub.FilePath,
		); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (s *Store) ListMediaForUser(userID string) ([]MediaItem, error) {
	rows, err := s.db.Query(`
		SELECT m.id, m.library_id, m.file_path, m.title, m.original_title, m.overview,
			m.media_type, m.series_name, m.season_number, m.episode_number, m.year,
			m.container, m.video_codec, m.audio_codec, m.width, m.height, m.bitrate,
			m.duration, m.file_size, m.poster_url, m.backdrop_url, m.genres, m.added_at,
			COALESCE(wp.position_sec, 0), COALESCE(wp.completed, 0)
		FROM media_items m
		LEFT JOIN watch_progress wp ON wp.media_id = m.id AND wp.user_id = ?
		ORDER BY m.added_at DESC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var items []MediaItem
	for rows.Next() {
		var m MediaItem
		var completedInt int
		if err := rows.Scan(
			&m.ID, &m.LibraryID, &m.FilePath, &m.Title, &m.OriginalTitle, &m.Overview,
			&m.MediaType, &m.SeriesName, &m.SeasonNumber, &m.EpisodeNumber, &m.Year,
			&m.Container, &m.VideoCodec, &m.AudioCodec, &m.Width, &m.Height, &m.Bitrate,
			&m.Duration, &m.FileSize, &m.PosterURL, &m.BackdropURL, &m.Genres, &m.AddedAt,
			&m.ProgressSec, &completedInt,
		); err != nil {
			return nil, err
		}
		m.Completed = completedInt == 1
		items = append(items, m)
	}
	return items, rows.Err()
}

func (s *Store) GetMediaByID(id, userID string) (*MediaItem, error) {
	var m MediaItem
	var completedInt int
	err := s.db.QueryRow(`
		SELECT m.id, m.library_id, m.file_path, m.title, m.original_title, m.overview,
			m.media_type, m.series_name, m.season_number, m.episode_number, m.year,
			m.container, m.video_codec, m.audio_codec, m.width, m.height, m.bitrate,
			m.duration, m.file_size, m.poster_url, m.backdrop_url, m.genres, m.added_at,
			COALESCE(wp.position_sec, 0), COALESCE(wp.completed, 0)
		FROM media_items m
		LEFT JOIN watch_progress wp ON wp.media_id = m.id AND wp.user_id = ?
		WHERE m.id = ?
	`, userID, id).Scan(
		&m.ID, &m.LibraryID, &m.FilePath, &m.Title, &m.OriginalTitle, &m.Overview,
		&m.MediaType, &m.SeriesName, &m.SeasonNumber, &m.EpisodeNumber, &m.Year,
		&m.Container, &m.VideoCodec, &m.AudioCodec, &m.Width, &m.Height, &m.Bitrate,
		&m.Duration, &m.FileSize, &m.PosterURL, &m.BackdropURL, &m.Genres, &m.AddedAt,
		&m.ProgressSec, &completedInt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	m.Completed = completedInt == 1
	return &m, err
}

func (s *Store) GetMediaByFilePath(path string) (*MediaItem, error) {
	var m MediaItem
	err := s.db.QueryRow(`SELECT id, file_path FROM media_items WHERE file_path = ?`, path).Scan(&m.ID, &m.FilePath)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &m, err
}

func (s *Store) ListSubtitles(mediaID string) ([]Subtitle, error) {
	rows, err := s.db.Query(`SELECT id, media_id, language, label, format, file_path FROM subtitles WHERE media_id = ?`, mediaID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var subs []Subtitle
	for rows.Next() {
		var sub Subtitle
		if err := rows.Scan(&sub.ID, &sub.MediaID, &sub.Language, &sub.Label, &sub.Format, &sub.FilePath); err != nil {
			return nil, err
		}
		subs = append(subs, sub)
	}
	return subs, rows.Err()
}

func (s *Store) GetSubtitleByID(id string) (*Subtitle, error) {
	var sub Subtitle
	err := s.db.QueryRow(`SELECT id, media_id, language, label, format, file_path FROM subtitles WHERE id = ?`, id).
		Scan(&sub.ID, &sub.MediaID, &sub.Language, &sub.Label, &sub.Format, &sub.FilePath)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &sub, err
}

func (s *Store) SaveWatchProgress(userID, mediaID string, pos, dur float64) error {
	completed := 0
	if dur > 0 && pos/dur >= 0.92 {
		completed = 1
	}
	_, err := s.db.Exec(`
		INSERT INTO watch_progress (user_id, media_id, position_sec, duration_sec, completed, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)
		ON CONFLICT(user_id, media_id) DO UPDATE SET
			position_sec = excluded.position_sec,
			duration_sec = excluded.duration_sec,
			completed = excluded.completed,
			updated_at = excluded.updated_at
	`, userID, mediaID, pos, dur, completed, time.Now().Unix())
	return err
}

func (s *Store) UpsertActiveStream(st ActiveStream) error {
	_, err := s.db.Exec(`
		INSERT INTO active_streams (id, user_id, username, media_id, media_title, play_mode, quality, client_ip, started_at, last_ping)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET
			play_mode = excluded.play_mode,
			quality = excluded.quality,
			last_ping = excluded.last_ping
	`, st.ID, st.UserID, st.Username, st.MediaID, st.MediaTitle, st.PlayMode, st.Quality, st.ClientIP, st.StartedAt, st.LastPing)
	return err
}

func (s *Store) ListActiveStreams() ([]ActiveStream, error) {
	cutoff := time.Now().Add(-45 * time.Second).Unix()
	_, _ = s.db.Exec(`DELETE FROM active_streams WHERE last_ping < ?`, cutoff)
	rows, err := s.db.Query(`
		SELECT id, user_id, username, media_id, media_title, play_mode, quality, client_ip, started_at, last_ping
		FROM active_streams ORDER BY started_at DESC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []ActiveStream
	for rows.Next() {
		var st ActiveStream
		if err := rows.Scan(&st.ID, &st.UserID, &st.Username, &st.MediaID, &st.MediaTitle, &st.PlayMode, &st.Quality, &st.ClientIP, &st.StartedAt, &st.LastPing); err != nil {
			return nil, err
		}
		list = append(list, st)
	}
	return list, rows.Err()
}

func (s *Store) RemoveActiveStream(id string) error {
	_, err := s.db.Exec(`DELETE FROM active_streams WHERE id = ?`, id)
	return err
}

func (s *Store) UpdateUserRole(id, role string) error {
	_, err := s.db.Exec(`UPDATE users SET role = ? WHERE id = ?`, role, id)
	return err
}

func (s *Store) DeleteUser(id string) error {
	_, err := s.db.Exec(`DELETE FROM users WHERE id = ?`, id)
	return err
}

func (s *Store) ToggleWatchlist(userID, mediaID string) (bool, error) {
	var exists int
	err := s.db.QueryRow(`SELECT COUNT(*) FROM watchlist WHERE user_id = ? AND media_id = ?`, userID, mediaID).Scan(&exists)
	if err != nil {
		return false, err
	}
	if exists > 0 {
		_, err = s.db.Exec(`DELETE FROM watchlist WHERE user_id = ? AND media_id = ?`, userID, mediaID)
		return false, err
	}
	_, err = s.db.Exec(`INSERT INTO watchlist (user_id, media_id, added_at) VALUES (?, ?, ?)`, userID, mediaID, time.Now().Unix())
	return true, err
}

func (s *Store) ListWatchlistIDs(userID string) ([]string, error) {
	rows, err := s.db.Query(`SELECT media_id FROM watchlist WHERE user_id = ? ORDER BY added_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func (s *Store) UpdateMediaMetadata(id, title, overview, posterURL, backdropURL, genres string, year int) error {
	_, err := s.db.Exec(`
		UPDATE media_items
		SET title = ?, overview = ?, poster_url = ?, backdrop_url = ?, genres = ?, year = ?
		WHERE id = ?
	`, title, overview, posterURL, backdropURL, genres, year, id)
	return err
}

