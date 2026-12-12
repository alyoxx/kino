package playback

import (
	"bufio"
	"context"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/kino-media/kino/internal/db"
)

type PlayMode string

const (
	ModeDirectPlay   PlayMode = "direct_play"
	ModeDirectStream PlayMode = "direct_stream"
	ModeTranscode    PlayMode = "transcode"
)

type ClientCapabilities struct {
	Containers       []string `json:"containers"`
	VideoCodecs      []string `json:"video_codecs"`
	AudioCodecs      []string `json:"audio_codecs"`
	MaxHeight        int      `json:"max_height"`
	RequestedQuality string   `json:"requested_quality"` // auto, original, 1080p, 720p, 480p
	ForceMode        string   `json:"force_mode,omitempty"`
}

type NegotiationResult struct {
	SessionID     string        `json:"session_id"`
	PlayMode      PlayMode      `json:"play_mode"`
	StreamURL     string        `json:"stream_url"`
	MimeType      string        `json:"mime_type"`
	Reason        string        `json:"reason"`
	HWAccel       string        `json:"hw_accel"`
	Subtitles     []SubtitleDTO `json:"subtitles"`
	Container     string        `json:"container"`
	VideoCodec    string        `json:"video_codec"`
	AudioCodec    string        `json:"audio_codec"`
	TargetQuality string        `json:"target_quality"`
}

type SubtitleDTO struct {
	ID       string `json:"id"`
	Language string `json:"language"`
	Label    string `json:"label"`
	URL      string `json:"url"`
}

type transcodeSession struct {
	id         string
	dir        string
	cmd        *exec.Cmd
	cancel     context.CancelFunc
	lastAccess time.Time
}

type Engine struct {
	store        *db.Store
	transcodeDir string
	hwAccel      string
	mu           sync.Mutex
	sessions     map[string]*transcodeSession
}

var safeSegmentRe = regexp.MustCompile(`^[a-zA-Z0-9_.-]+$`)

func NewEngine(store *db.Store, transcodeDir, preferredHW string) *Engine {
	hw := DetectHWAccel(preferredHW)
	e := &Engine{
		store:        store,
		transcodeDir: transcodeDir,
		hwAccel:      hw,
		sessions:     make(map[string]*transcodeSession),
	}
	go e.cleanupLoop()
	return e
}

func (e *Engine) HWAccel() string {
	return e.hwAccel
}

func DetectHWAccel(preferred string) string {
	if preferred != "" && preferred != "auto" {
		return preferred
	}
	out, err := exec.Command("ffmpeg", "-hide_banner", "-encoders").Output()
	if err != nil {
		return "software"
	}
	encoders := string(out)
	switch runtime.GOOS {
	case "darwin":
		if strings.Contains(encoders, "h264_videotoolbox") {
			return "videotoolbox"
		}
	case "linux":
		if _, err := os.Stat("/dev/dri/renderD128"); err == nil && strings.Contains(encoders, "h264_vaapi") {
			return "vaapi"
		}
		if strings.Contains(encoders, "h264_nvenc") {
			return "nvenc"
		}
		if strings.Contains(encoders, "h264_qsv") {
			return "qsv"
		}
	case "windows":
		if strings.Contains(encoders, "h264_nvenc") {
			return "nvenc"
		}
		if strings.Contains(encoders, "h264_qsv") {
			return "qsv"
		}
	}
	return "software"
}

func (e *Engine) Negotiate(item db.MediaItem, subs []db.Subtitle, caps ClientCapabilities, userID, username, clientIP string) NegotiationResult {
	sessionID := uuid.NewString()
	mode, reason, targetQuality := decidePlayMode(item, caps)

	subDTOs := make([]SubtitleDTO, 0, len(subs))
	for _, sub := range subs {
		subDTOs = append(subDTOs, SubtitleDTO{
			ID:       sub.ID,
			Language: sub.Language,
			Label:    sub.Label,
			URL:      fmt.Sprintf("/api/subtitles/%s/%s.vtt", item.ID, sub.ID),
		})
	}

	streamURL := fmt.Sprintf("/api/stream/%s?session=%s", item.ID, sessionID)
	mimeType := containerMime(item.Container)
	if mode == ModeDirectStream {
		streamURL = fmt.Sprintf("/api/remux/%s?session=%s", item.ID, sessionID)
		mimeType = "video/mp4"
	} else if mode == ModeTranscode {
		streamURL = fmt.Sprintf("/api/hls/%s/%s/index.m3u8?quality=%s", item.ID, sessionID, targetQuality)
		mimeType = "application/vnd.apple.mpegurl"
	}

	_ = e.store.UpsertActiveStream(db.ActiveStream{
		ID:         sessionID,
		UserID:     userID,
		Username:   username,
		MediaID:    item.ID,
		MediaTitle: item.Title,
		PlayMode:   string(mode),
		Quality:    targetQuality,
		ClientIP:   clientIP,
		StartedAt:  time.Now().Unix(),
		LastPing:   time.Now().Unix(),
	})

	return NegotiationResult{
		SessionID:     sessionID,
		PlayMode:      mode,
		StreamURL:     streamURL,
		MimeType:      mimeType,
		Reason:        reason,
		HWAccel:       e.hwAccel,
		Subtitles:     subDTOs,
		Container:     item.Container,
		VideoCodec:    item.VideoCodec,
		AudioCodec:    item.AudioCodec,
		TargetQuality: targetQuality,
	}
}

func decidePlayMode(item db.MediaItem, caps ClientCapabilities) (PlayMode, string, string) {
	q := strings.ToLower(strings.TrimSpace(caps.RequestedQuality))
	if q == "" {
		q = "auto"
	}

	if caps.ForceMode == string(ModeTranscode) || (q != "auto" && q != "original") {
		return ModeTranscode, "Adaptive bitrate transcode requested (" + q + ")", q
	}

	containerOK := containsFold(caps.Containers, item.Container) || (item.Container == "m4v" && containsFold(caps.Containers, "mp4"))
	videoOK := item.VideoCodec == "" || containsFold(caps.VideoCodecs, normalizeVideoCodec(item.VideoCodec))
	audioOK := item.AudioCodec == "" || containsFold(caps.AudioCodecs, normalizeAudioCodec(item.AudioCodec))

	if containerOK && videoOK && audioOK {
		return ModeDirectPlay, "Native container and codecs supported by client", "original"
	}
	if videoOK && audioOK {
		return ModeDirectStream, fmt.Sprintf("Container %s remuxed to fragmented MP4 without re-encoding", strings.ToUpper(item.Container)), "original"
	}
	return ModeTranscode, fmt.Sprintf("Transcoding incompatible streams (%s/%s)", item.VideoCodec, item.AudioCodec), "1080p"
}

func normalizeVideoCodec(c string) string {
	switch strings.ToLower(c) {
	case "h264", "avc", "avc1":
		return "h264"
	case "hevc", "h265", "hev1", "hvc1":
		return "hevc"
	case "av1", "av01":
		return "av1"
	case "vp9":
		return "vp9"
	default:
		return strings.ToLower(c)
	}
}

func normalizeAudioCodec(c string) string {
	switch strings.ToLower(c) {
	case "aac", "mp4a":
		return "aac"
	case "opus":
		return "opus"
	case "mp3":
		return "mp3"
	case "flac":
		return "flac"
	default:
		return strings.ToLower(c)
	}
}

func containsFold(slice []string, target string) bool {
	for _, s := range slice {
		if strings.EqualFold(s, target) {
			return true
		}
	}
	return false
}

func containerMime(c string) string {
	switch strings.ToLower(c) {
	case "webm":
		return "video/webm"
	case "mkv":
		return "video/x-matroska"
	default:
		return "video/mp4"
	}
}

// ServeDirectPlay streams the original file using HTTP 206 Partial Content (Accept-Ranges: bytes).
func (e *Engine) ServeDirectPlay(w http.ResponseWriter, r *http.Request, item db.MediaItem) {
	f, err := os.Open(item.FilePath)
	if err != nil {
		http.Error(w, "media file unavailable", http.StatusNotFound)
		return
	}
	defer f.Close()

	stat, err := f.Stat()
	if err != nil {
		http.Error(w, "media stat failed", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Accept-Ranges", "bytes")
	w.Header().Set("Content-Type", containerMime(item.Container))
	w.Header().Set("X-Kino-Play-Mode", string(ModeDirectPlay))
	http.ServeContent(w, r, filepath.Base(item.FilePath), stat.ModTime(), f)
}

// ServeDirectStream remuxes container on-the-fly (-c copy) into fragmented MP4 with zero video re-encoding.
func (e *Engine) ServeDirectStream(w http.ResponseWriter, r *http.Request, item db.MediaItem) {
	cmd := exec.CommandContext(
		r.Context(),
		"ffmpeg",
		"-hide_banner",
		"-loglevel", "error",
		"-i", item.FilePath,
		"-c:v", "copy",
		"-c:a", "copy",
		"-movflags", "frag_keyframe+empty_moov+default_base_moof",
		"-f", "mp4",
		"pipe:1",
	)

	stdout, err := cmd.StdoutPipe()
	if err != nil {
		http.Error(w, "remux pipe error", http.StatusInternalServerError)
		return
	}
	if err := cmd.Start(); err != nil {
		http.Error(w, "remux failed to start", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "video/mp4")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Kino-Play-Mode", string(ModeDirectStream))

	_, _ = io.Copy(w, stdout)
	_ = cmd.Wait()
}

// ServeHLSPlaylist starts an on-demand ffmpeg HLS transcode session if needed and serves index.m3u8.
func (e *Engine) ServeHLSPlaylist(w http.ResponseWriter, r *http.Request, item db.MediaItem, sessionID, quality string) {
	if !safeSegmentRe.MatchString(sessionID) {
		http.Error(w, "invalid session id", http.StatusBadRequest)
		return
	}

	sess, err := e.ensureHLSSession(item, sessionID, quality)
	if err != nil {
		http.Error(w, "transcode initialization failed", http.StatusInternalServerError)
		return
	}

	playlistPath := filepath.Join(sess.dir, "index.m3u8")
	deadline := time.Now().Add(12 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(playlistPath); err == nil {
			break
		}
		select {
		case <-r.Context().Done():
			return
		case <-time.After(150 * time.Millisecond):
		}
	}

	data, err := os.ReadFile(playlistPath)
	if err != nil {
		http.Error(w, "playlist not ready", http.StatusServiceUnavailable)
		return
	}

	w.Header().Set("Content-Type", "application/vnd.apple.mpegurl")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("X-Kino-Play-Mode", string(ModeTranscode))
	_, _ = w.Write(data)
}

func (e *Engine) ServeHLSSegment(w http.ResponseWriter, r *http.Request, sessionID, segment string) {
	if !safeSegmentRe.MatchString(sessionID) || !safeSegmentRe.MatchString(segment) {
		http.Error(w, "invalid segment path", http.StatusBadRequest)
		return
	}

	e.mu.Lock()
	sess, ok := e.sessions[sessionID]
	if ok {
		sess.lastAccess = time.Now()
	}
	e.mu.Unlock()

	if !ok {
		http.Error(w, "session expired", http.StatusNotFound)
		return
	}

	resolved := filepath.Clean(filepath.Join(sess.dir, segment))
	if !strings.HasPrefix(resolved, sess.dir+string(filepath.Separator)) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}

	w.Header().Set("Content-Type", "video/mp2t")
	http.ServeFile(w, r, resolved)
}

func (e *Engine) ensureHLSSession(item db.MediaItem, sessionID, quality string) (*transcodeSession, error) {
	e.mu.Lock()
	if existing, ok := e.sessions[sessionID]; ok {
		existing.lastAccess = time.Now()
		e.mu.Unlock()
		return existing, nil
	}

	sessDir := filepath.Join(e.transcodeDir, sessionID)
	if err := os.MkdirAll(sessDir, 0o750); err != nil {
		e.mu.Unlock()
		return nil, err
	}

	ctx, cancel := context.WithCancel(context.Background())
	args := e.buildTranscodeArgs(item.FilePath, sessDir, quality)
	cmd := exec.CommandContext(ctx, "ffmpeg", args...)
	if err := cmd.Start(); err != nil {
		cancel()
		e.mu.Unlock()
		return nil, err
	}

	sess := &transcodeSession{
		id:         sessionID,
		dir:        sessDir,
		cmd:        cmd,
		cancel:     cancel,
		lastAccess: time.Now(),
	}
	e.sessions[sessionID] = sess
	e.mu.Unlock()

	go func() {
		_ = cmd.Wait()
	}()

	return sess, nil
}

func (e *Engine) buildTranscodeArgs(inputPath, outDir, quality string) []string {
	scaleHeight := 1080
	videoBitrate := "5000k"
	maxRate := "5500k"
	bufSize := "10000k"
	switch quality {
	case "720p":
		scaleHeight = 720
		videoBitrate = "2800k"
		maxRate = "3200k"
		bufSize = "6000k"
	case "480p":
		scaleHeight = 480
		videoBitrate = "1200k"
		maxRate = "1500k"
		bufSize = "3000k"
	}

	args := []string{"-hide_banner", "-loglevel", "error", "-y"}
	encoder := "libx264"
	vf := fmt.Sprintf("scale=-2:'min(%d,ih)'", scaleHeight)

	switch e.hwAccel {
	case "vaapi":
		args = append(args, "-hwaccel", "vaapi", "-hwaccel_device", "/dev/dri/renderD128", "-hwaccel_output_format", "vaapi")
		encoder = "h264_vaapi"
		vf = fmt.Sprintf("scale_vaapi=w=-2:h='min(%d,ih)'", scaleHeight)
	case "nvenc":
		args = append(args, "-hwaccel", "cuda")
		encoder = "h264_nvenc"
	case "videotoolbox":
		encoder = "h264_videotoolbox"
	case "qsv":
		args = append(args, "-hwaccel", "qsv")
		encoder = "h264_qsv"
	}

	args = append(args,
		"-i", inputPath,
		"-vf", vf,
		"-c:v", encoder,
	)
	if encoder == "libx264" {
		args = append(args, "-preset", "veryfast", "-pix_fmt", "yuv420p")
	}

	args = append(args,
		"-b:v", videoBitrate,
		"-maxrate", maxRate,
		"-bufsize", bufSize,
		"-c:a", "aac",
		"-ac", "2",
		"-b:a", "192k",
		"-f", "hls",
		"-hls_time", "4",
		"-hls_list_size", "0",
		"-hls_playlist_type", "event",
		"-hls_segment_filename", filepath.Join(outDir, "seg_%05d.ts"),
		filepath.Join(outDir, "index.m3u8"),
	)
	return args
}

func (e *Engine) cleanupLoop() {
	ticker := time.NewTicker(30 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		cutoff := time.Now().Add(-3 * time.Minute)
		e.mu.Lock()
		for id, sess := range e.sessions {
			if sess.lastAccess.Before(cutoff) {
				sess.cancel()
				_ = os.RemoveAll(sess.dir)
				delete(e.sessions, id)
			}
		}
		e.mu.Unlock()
	}
}

func (e *Engine) Shutdown() {
	e.mu.Lock()
	defer e.mu.Unlock()
	for id, sess := range e.sessions {
		sess.cancel()
		_ = os.RemoveAll(sess.dir)
		delete(e.sessions, id)
	}
}

// ServeSubtitleVTT serves .vtt directly or converts .srt to WebVTT on-the-fly.
func ServeSubtitleVTT(w http.ResponseWriter, sub db.Subtitle) {
	f, err := os.Open(sub.FilePath)
	if err != nil {
		http.Error(w, "subtitle not found", http.StatusNotFound)
		return
	}
	defer f.Close()

	w.Header().Set("Content-Type", "text/vtt; charset=utf-8")
	w.Header().Set("Cache-Control", "public, max-age=3600")

	if strings.EqualFold(sub.Format, "vtt") {
		_, _ = io.Copy(w, f)
		return
	}

	_, _ = w.Write([]byte("WEBVTT\n\n"))
	scanner := bufio.NewScanner(f)
	reTiming := regexp.MustCompile(`(\d{2}:\d{2}:\d{2}),(\d{3})`)
	for scanner.Scan() {
		line := strings.TrimSuffix(scanner.Text(), "\r")
		if reTiming.MatchString(line) {
			line = reTiming.ReplaceAllString(line, "$1.$2")
		}
		_, _ = fmt.Fprintln(w, line)
	}
}
