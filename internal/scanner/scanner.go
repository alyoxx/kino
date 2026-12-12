package scanner

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"html"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/kino-media/kino/internal/db"
)

var videoExts = map[string]bool{
	".mp4":  true,
	".mkv":  true,
	".webm": true,
	".mov":  true,
	".m4v":  true,
	".avi":  true,
	".ts":   true,
}

var subExts = map[string]bool{
	".srt": true,
	".vtt": true,
}

var (
	reEpisode = regexp.MustCompile(`(?i)^(.+?)[.\s_-]+S(\d{1,2})E(\d{1,2})(?:[.\s_-]+(.*))?$`)
	reYear    = regexp.MustCompile(`(?i)^(.+?)[.\s_-]*[\(\[]?((?:19|20)\d{2})[\)\]]?(?:[.\s_-]+.*)?$`)
	reNoise   = regexp.MustCompile(`(?i)\b(1080p|2160p|4k|720p|480p|x264|x265|h264|h265|hevc|av1|bluray|web-dl|webrip|hdr|aac|dts|ac3|remux)\b`)
)

type ffprobeOutput struct {
	Format struct {
		FormatName string `json:"format_name"`
		Duration   string `json:"duration"`
		BitRate    string `json:"bit_rate"`
		Size       string `json:"size"`
	} `json:"format"`
	Streams []struct {
		CodecType string `json:"codec_type"`
		CodecName string `json:"codec_name"`
		Width     int    `json:"width"`
		Height    int    `json:"height"`
	} `json:"streams"`
}

type Scanner struct {
	store      *db.Store
	artworkDir string
	mu         sync.Mutex
	scanning   bool
}

func New(store *db.Store, artworkDir string) *Scanner {
	return &Scanner{
		store:      store,
		artworkDir: artworkDir,
	}
}

func (s *Scanner) IsScanning() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.scanning
}

func (s *Scanner) ScanAll(ctx context.Context) (int, error) {
	s.mu.Lock()
	if s.scanning {
		s.mu.Unlock()
		return 0, nil
	}
	s.scanning = true
	s.mu.Unlock()

	defer func() {
		s.mu.Lock()
		s.scanning = false
		s.mu.Unlock()
	}()

	libs, err := s.store.ListLibraries()
	if err != nil {
		return 0, err
	}

	total := 0
	for _, lib := range libs {
		if ctx.Err() != nil {
			return total, ctx.Err()
		}
		n, err := s.scanLibrary(ctx, lib)
		if err != nil {
			continue
		}
		total += n
		_ = s.store.UpdateLibraryScanned(lib.ID, time.Now().Unix())
	}
	return total, nil
}

func (s *Scanner) scanLibrary(ctx context.Context, lib db.Library) (int, error) {
	info, err := os.Stat(lib.Path)
	if err != nil || !info.IsDir() {
		return 0, fmt.Errorf("library path unavailable: %s", lib.Path)
	}

	count := 0
	err = filepath.WalkDir(lib.Path, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil || ctx.Err() != nil {
			return nil
		}
		if d.IsDir() {
			if strings.HasPrefix(d.Name(), ".") && path != lib.Path {
				return filepath.SkipDir
			}
			return nil
		}

		ext := strings.ToLower(filepath.Ext(d.Name()))
		if !videoExts[ext] {
			return nil
		}

		item, err := s.buildMediaItem(ctx, lib, path)
		if err != nil {
			return nil
		}
		if err := s.store.UpsertMediaItem(item); err != nil {
			return nil
		}

		subs := discoverSubtitles(path, item.ID)
		_ = s.store.ReplaceSubtitles(item.ID, subs)
		count++
		return nil
	})
	return count, err
}

func (s *Scanner) buildMediaItem(ctx context.Context, lib db.Library, filePath string) (db.MediaItem, error) {
	stat, err := os.Stat(filePath)
	if err != nil {
		return db.MediaItem{}, err
	}

	existing, _ := s.store.GetMediaByFilePath(filePath)
	id := uuid.NewString()
	if existing != nil && existing.ID != "" {
		id = existing.ID
	}

	parsed := parseFilename(filePath, lib.MediaType)
	probe, _ := probeMedia(ctx, filePath)

	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(filePath)), ".")
	container := ext
	if probe != nil && probe.Format.FormatName != "" {
		container = normalizeContainer(probe.Format.FormatName, ext)
	}

	var videoCodec, audioCodec string
	var width, height int
	var duration float64
	var bitrate int64

	if probe != nil {
		duration, _ = strconv.ParseFloat(probe.Format.Duration, 64)
		bitrate, _ = strconv.ParseInt(probe.Format.BitRate, 10, 64)
		for _, st := range probe.Streams {
			if st.CodecType == "video" && videoCodec == "" {
				videoCodec = strings.ToLower(st.CodecName)
				width = st.Width
				height = st.Height
			}
			if st.CodecType == "audio" && audioCodec == "" {
				audioCodec = strings.ToLower(st.CodecName)
			}
		}
	}

	posterURL := findSidecarArtwork(filePath, "poster")
	backdropURL := findSidecarArtwork(filePath, "backdrop")
	if posterURL == "" {
		posterURL = s.ensureFallbackPoster(id, parsed.Title, parsed.Year)
	}
	if backdropURL == "" {
		backdropURL = posterURL
	}

	overview := fmt.Sprintf("Indexed from %s library (%s).", lib.Name, strings.ToUpper(container))
	if parsed.MediaType == "episode" {
		overview = fmt.Sprintf("%s · Season %d Episode %d", parsed.SeriesName, parsed.SeasonNumber, parsed.EpisodeNumber)
	}

	return db.MediaItem{
		ID:            id,
		LibraryID:     lib.ID,
		FilePath:      filePath,
		Title:         parsed.Title,
		OriginalTitle: filepath.Base(filePath),
		Overview:      overview,
		MediaType:     parsed.MediaType,
		SeriesName:    parsed.SeriesName,
		SeasonNumber:  parsed.SeasonNumber,
		EpisodeNumber: parsed.EpisodeNumber,
		Year:          parsed.Year,
		Container:     container,
		VideoCodec:    videoCodec,
		AudioCodec:    audioCodec,
		Width:         width,
		Height:        height,
		Bitrate:       bitrate,
		Duration:      duration,
		FileSize:      stat.Size(),
		PosterURL:     posterURL,
		BackdropURL:   backdropURL,
		Genres:        "Library",
		AddedAt:       stat.ModTime().Unix(),
	}, nil
}

func probeMedia(ctx context.Context, filePath string) (*ffprobeOutput, error) {
	probeCtx, cancel := context.WithTimeout(ctx, 12*time.Second)
	defer cancel()

	cmd := exec.CommandContext(
		probeCtx,
		"ffprobe",
		"-v", "quiet",
		"-print_format", "json",
		"-show_format",
		"-show_streams",
		filePath,
	)
	out, err := cmd.Output()
	if err != nil {
		return nil, err
	}
	var parsed ffprobeOutput
	if err := json.Unmarshal(out, &parsed); err != nil {
		return nil, err
	}
	return &parsed, nil
}

type parsedName struct {
	Title         string
	MediaType     string
	SeriesName    string
	SeasonNumber  int
	EpisodeNumber int
	Year          int
}

func parseFilename(fullPath, libType string) parsedName {
	base := strings.TrimSuffix(filepath.Base(fullPath), filepath.Ext(fullPath))
	if m := reEpisode.FindStringSubmatch(base); len(m) >= 4 {
		season, _ := strconv.Atoi(m[2])
		ep, _ := strconv.Atoi(m[3])
		series := cleanTitle(m[1])
		epTitle := cleanTitle(m[4])
		if epTitle == "" {
			epTitle = fmt.Sprintf("%s — S%02dE%02d", series, season, ep)
		}
		return parsedName{
			Title:         epTitle,
			MediaType:     "episode",
			SeriesName:    series,
			SeasonNumber:  season,
			EpisodeNumber: ep,
		}
	}

	mediaType := "movie"
	if libType == "shows" {
		mediaType = "episode"
	}

	if m := reYear.FindStringSubmatch(base); len(m) >= 3 {
		year, _ := strconv.Atoi(m[2])
		return parsedName{
			Title:     cleanTitle(m[1]),
			MediaType: mediaType,
			Year:      year,
		}
	}

	return parsedName{
		Title:     cleanTitle(base),
		MediaType: mediaType,
	}
}

func cleanTitle(raw string) string {
	s := reNoise.ReplaceAllString(raw, " ")
	s = strings.NewReplacer(".", " ", "_", " ", "-", " ").Replace(s)
	return strings.Join(strings.Fields(s), " ")
}

func normalizeContainer(formatName, ext string) string {
	f := strings.ToLower(formatName)
	switch {
	case strings.Contains(f, "matroska"), ext == "mkv":
		return "mkv"
	case strings.Contains(f, "webm"), ext == "webm":
		return "webm"
	case strings.Contains(f, "mp4"), strings.Contains(f, "mov"), ext == "mp4", ext == "m4v", ext == "mov":
		return "mp4"
	default:
		return ext
	}
}

func discoverSubtitles(videoPath, mediaID string) []db.Subtitle {
	dir := filepath.Dir(videoPath)
	base := strings.TrimSuffix(filepath.Base(videoPath), filepath.Ext(videoPath))
	entries, err := os.ReadDir(dir)
	if err != nil {
		return nil
	}

	var subs []db.Subtitle
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		ext := strings.ToLower(filepath.Ext(name))
		if !subExts[ext] {
			continue
		}
		stem := strings.TrimSuffix(name, filepath.Ext(name))
		if stem != base && !strings.HasPrefix(stem, base+".") {
			continue
		}
		lang := "en"
		label := "English"
		if strings.HasPrefix(stem, base+".") {
			suffix := strings.TrimPrefix(stem, base+".")
			if suffix != "" {
				lang = strings.ToLower(suffix)
				label = strings.ToUpper(suffix)
			}
		}
		subs = append(subs, db.Subtitle{
			ID:       uuid.NewString(),
			MediaID:  mediaID,
			Language: lang,
			Label:    label,
			Format:   strings.TrimPrefix(ext, "."),
			FilePath: filepath.Join(dir, name),
		})
	}
	return subs
}

func findSidecarArtwork(videoPath, kind string) string {
	dir := filepath.Dir(videoPath)
	base := strings.TrimSuffix(filepath.Base(videoPath), filepath.Ext(videoPath))
	candidates := []string{
		filepath.Join(dir, base+"-"+kind+".jpg"),
		filepath.Join(dir, base+"-"+kind+".png"),
		filepath.Join(dir, kind+".jpg"),
		filepath.Join(dir, kind+".png"),
	}
	if kind == "backdrop" {
		candidates = append(candidates,
			filepath.Join(dir, "fanart.jpg"),
			filepath.Join(dir, base+"-fanart.jpg"),
		)
	}
	for _, p := range candidates {
		if _, err := os.Stat(p); err == nil {
			return "/api/artwork/sidecar?path=" + urlEncodePath(p)
		}
	}
	return ""
}

func urlEncodePath(p string) string {
	r := strings.NewReplacer("%", "%25", " ", "%20", "&", "%26", "#", "%23", "?", "%3F")
	return r.Replace(p)
}

func (s *Scanner) ensureFallbackPoster(mediaID, title string, year int) string {
	sum := sha256.Sum256([]byte(mediaID))
	hueA := int(sum[0])%40 + 210
	hueB := int(sum[1])%35 + 15
	filename := hex.EncodeToString(sum[:8]) + ".svg"
	outPath := filepath.Join(s.artworkDir, filename)

	if _, err := os.Stat(outPath); err != nil {
		yearLine := ""
		if year > 0 {
			yearLine = fmt.Sprintf(`<text x="36" y="492" fill="rgba(255,255,255,0.62)" font-family="sans-serif" font-size="18" font-weight="500">%d</text>`, year)
		}
		svg := fmt.Sprintf(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560" width="400" height="560">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%%" stop-color="hsl(%d, 28%%, 14%%)" />
      <stop offset="100%%" stop-color="hsl(%d, 24%%, 7%%)" />
    </linearGradient>
    <radialGradient id="glow" cx="0.25" cy="0.2" r="0.75">
      <stop offset="0%%" stop-color="hsl(%d, 75%%, 52%%)" stop-opacity="0.24" />
      <stop offset="100%%" stop-color="transparent" />
    </radialGradient>
  </defs>
  <rect width="400" height="560" fill="url(#bg)" />
  <rect width="400" height="560" fill="url(#glow)" />
  <rect x="20" y="20" width="360" height="520" rx="12" fill="none" stroke="rgba(255,255,255,0.08)" />
  <text x="36" y="458" fill="#F5F5F7" font-family="sans-serif" font-size="28" font-weight="700">%s</text>
  %s
</svg>`, hueA, hueA+10, hueB, html.EscapeString(truncateRunes(title, 26)), yearLine)
		_ = os.WriteFile(outPath, []byte(svg), 0o644)
	}
	return "/api/artwork/generated/" + filename
}

func truncateRunes(s string, max int) string {
	r := []rune(s)
	if len(r) <= max {
		return s
	}
	return string(r[:max-1]) + "…"
}

// StartWatcher periodically scans configured libraries in the background.
func (s *Scanner) StartWatcher(ctx context.Context, interval time.Duration) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			_, _ = s.ScanAll(ctx)
		}
	}
}
