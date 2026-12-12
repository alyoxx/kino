package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/alyoxx/kino/internal/auth"
	"github.com/alyoxx/kino/internal/config"
	"github.com/alyoxx/kino/internal/daemon"
	"github.com/alyoxx/kino/internal/db"
	"github.com/alyoxx/kino/internal/metadata"
	"github.com/alyoxx/kino/internal/playback"
	"github.com/alyoxx/kino/internal/scanner"
	"github.com/alyoxx/kino/internal/tunnel"
	"github.com/alyoxx/kino/internal/updater"
	"github.com/alyoxx/kino/web"
)

type Server struct {
	cfg       *config.Config
	store     *db.Store
	scanner   *scanner.Scanner
	engine    *playback.Engine
	tunnel    *tunnel.Manager
	meta      *metadata.Client
	startedAt time.Time
	httpSrv   *http.Server
}

func New(cfg *config.Config, store *db.Store, sc *scanner.Scanner, eng *playback.Engine, tm *tunnel.Manager) *Server {
	s := &Server{
		cfg:       cfg,
		store:     store,
		scanner:   sc,
		engine:    eng,
		tunnel:    tm,
		meta:      metadata.NewClient(),
		startedAt: time.Now(),
	}

	mux := http.NewServeMux()
	s.registerRoutes(mux)

	s.httpSrv = &http.Server{
		Addr:              fmt.Sprintf("%s:%d", cfg.Host, cfg.Port),
		Handler:           securityHeaders(mux),
		ReadHeaderTimeout: 10 * time.Second,
	}
	return s
}

func (s *Server) ListenAndServe() error {
	ln, err := net.Listen("tcp", s.httpSrv.Addr)
	if err != nil {
		return err
	}
	return s.httpSrv.Serve(ln)
}

func (s *Server) Shutdown(ctx context.Context) error {
	s.engine.Shutdown()
	_ = s.tunnel.Disable()
	return s.httpSrv.Shutdown(ctx)
}

func (s *Server) registerRoutes(mux *http.ServeMux) {
	// Public routes
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/auth/status", s.handleAuthStatus)
	mux.HandleFunc("POST /api/auth/setup", s.handleAuthSetup)
	mux.HandleFunc("POST /api/auth/register", s.handleAuthRegister)
	mux.HandleFunc("POST /api/auth/login", s.handleAuthLogin)
	mux.HandleFunc("GET /api/catalog", s.handlePublicCatalog)
	mux.HandleFunc("GET /api/discover/tvmaze", s.handleDiscoverTVMaze)
	mux.HandleFunc("GET /api/discover/tvmaze/{id}", s.handleDiscoverTVMazeShow)
	mux.HandleFunc("GET /api/artwork/generated/{file}", s.handleGeneratedArtwork)
	mux.HandleFunc("GET /api/artwork/sidecar", s.handleSidecarArtwork)

	// Authenticated routes
	authed := func(h http.HandlerFunc) http.Handler {
		return auth.Middleware(s.cfg.JWTSecret, h)
	}
	adminOnly := func(h http.HandlerFunc) http.Handler {
		return auth.Middleware(s.cfg.JWTSecret, auth.RequireAdmin(h))
	}

	mux.Handle("GET /api/auth/me", authed(s.handleMe))
	mux.Handle("POST /api/auth/users", adminOnly(s.handleCreateUser))
	mux.Handle("GET /api/users", adminOnly(s.handleListUsers))
	mux.Handle("PATCH /api/users/{id}/role", adminOnly(s.handleUpdateUserRole))
	mux.Handle("DELETE /api/users/{id}", adminOnly(s.handleDeleteUser))

	mux.Handle("GET /api/media", authed(s.handleListMedia))
	mux.Handle("GET /api/media/{id}", authed(s.handleGetMedia))
	mux.Handle("GET /api/watchlist", authed(s.handleListWatchlist))
	mux.Handle("POST /api/watchlist/{id}", authed(s.handleToggleWatchlist))

	mux.Handle("GET /api/libraries", authed(s.handleListLibraries))
	mux.Handle("POST /api/libraries", adminOnly(s.handleAddLibrary))
	mux.Handle("DELETE /api/libraries/{id}", adminOnly(s.handleDeleteLibrary))
	mux.Handle("POST /api/libraries/scan", adminOnly(s.handleScanLibraries))

	mux.Handle("GET /api/settings/metadata", adminOnly(s.handleGetMetadataSettings))
	mux.Handle("POST /api/settings/metadata", adminOnly(s.handleSaveMetadataSettings))
	mux.Handle("POST /api/settings/tmdb/verify", adminOnly(s.handleVerifyTMDB))
	mux.Handle("POST /api/metadata/search", adminOnly(s.handleMetadataSearch))
	mux.Handle("POST /api/metadata/apply", adminOnly(s.handleMetadataApply))

	mux.Handle("POST /api/playback/negotiate", authed(s.handleNegotiate))
	mux.Handle("GET /api/stream/{id}", authed(s.handleDirectPlay))
	mux.Handle("GET /api/remux/{id}", authed(s.handleDirectStream))
	mux.Handle("GET /api/hls/{id}/{session}/index.m3u8", authed(s.handleHLSPlaylist))
	mux.Handle("GET /api/hls/{id}/{session}/{segment}", authed(s.handleHLSSegment))
	mux.Handle("GET /api/subtitles/{mediaId}/{subId}", authed(s.handleSubtitle))
	mux.Handle("POST /api/progress", authed(s.handleSaveProgress))

	mux.Handle("GET /api/system/status", authed(s.handleSystemStatus))
	mux.Handle("DELETE /api/streams/{id}", adminOnly(s.handleTerminateStream))
	mux.Handle("POST /api/tunnel/enable", adminOnly(s.handleTunnelEnable))
	mux.Handle("POST /api/tunnel/disable", adminOnly(s.handleTunnelDisable))
	mux.Handle("GET /api/system/update", adminOnly(s.handleUpdateCheck))
	mux.Handle("POST /api/system/update", adminOnly(s.handleUpdateApply))

	// Local loopback status endpoint for CLI/TUI control center
	mux.HandleFunc("GET /api/internal/tui-status", s.handleInternalTUIStatus)

	// Embedded React SPA
	distFS, err := fs.Sub(web.Dist, "dist")
	if err == nil {
		fileServer := http.FileServer(http.FS(distFS))
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			if strings.HasPrefix(r.URL.Path, "/api/") {
				http.NotFound(w, r)
				return
			}
			clean := strings.TrimPrefix(filepath.Clean(r.URL.Path), "/")
			if clean != "" && clean != "." {
				if f, openErr := distFS.Open(clean); openErr == nil {
					_ = f.Close()
					fileServer.ServeHTTP(w, r)
					return
				}
			}
			indexBytes, readErr := fs.ReadFile(distFS, "index.html")
			if readErr != nil {
				http.Error(w, "Kino web bundle not built yet", http.StatusServiceUnavailable)
				return
			}
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			_, _ = w.Write(indexBytes)
		})
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{
		"status":  "ok",
		"version": config.Version,
	})
}

func (s *Server) handleAuthStatus(w http.ResponseWriter, r *http.Request) {
	admins, err := s.store.CountAdmins()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	users, err := s.store.ListUsers()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"needs_setup": admins == 0,
		"profiles":    users,
	})
}

func (s *Server) handleAuthSetup(w http.ResponseWriter, r *http.Request) {
	admins, err := s.store.CountAdmins()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if admins > 0 {
		writeError(w, http.StatusConflict, "administrator account already configured")
		return
	}

	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	req.Username = strings.TrimSpace(strings.ToLower(req.Username))
	if req.Username == "" {
		req.Username = "admin"
	}
	if req.DisplayName == "" {
		req.DisplayName = "Admin"
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}

	u := db.User{
		ID:           uuid.NewString(),
		Username:     req.Username,
		DisplayName:  req.DisplayName,
		Role:         "admin",
		PasswordHash: hash,
		AvatarColor:  "#f59e0b",
		CreatedAt:    time.Now().Unix(),
	}
	if err := s.store.CreateUser(u); err != nil {
		writeError(w, http.StatusBadRequest, "could not create admin account")
		return
	}

	tok, err := auth.SignToken(auth.Claims{
		UserID:      u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		Role:        u.Role,
	}, s.cfg.JWTSecret)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "failed to issue token")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "user": u})
}

func (s *Server) handleAuthLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username string `json:"username"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}

	u, err := s.store.GetUserByUsername(strings.TrimSpace(strings.ToLower(req.Username)))
	if err != nil || u == nil {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}

	// Optional environment override for admin password
	envAdminPass := os.Getenv("KINO_ADMIN_PASSWORD")
	valid := false
	if u.Role == "admin" && envAdminPass != "" {
		valid = req.Password == envAdminPass
	} else {
		valid = auth.VerifyPassword(req.Password, u.PasswordHash)
	}
	if !valid {
		writeError(w, http.StatusUnauthorized, "invalid credentials")
		return
	}

	tok, err := auth.SignToken(auth.Claims{
		UserID:      u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		Role:        u.Role,
	}, s.cfg.JWTSecret)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token error")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": tok, "user": u})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	u, err := s.store.GetUserByID(claims.UserID)
	if err != nil || u == nil {
		writeError(w, http.StatusNotFound, "user not found")
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handleCreateUser(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Role        string `json:"role"`
		Password    string `json:"password"`
		AvatarColor string `json:"avatar_color"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	req.Username = strings.TrimSpace(strings.ToLower(req.Username))
	if req.Username == "" || req.DisplayName == "" {
		writeError(w, http.StatusBadRequest, "username and display_name are required")
		return
	}
	if req.Role != "member" && req.Role != "guest" && req.Role != "admin" {
		req.Role = "member"
	}
	if req.AvatarColor == "" {
		req.AvatarColor = "#38bdf8"
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u := db.User{
		ID:           uuid.NewString(),
		Username:     req.Username,
		DisplayName:  req.DisplayName,
		Role:         req.Role,
		PasswordHash: hash,
		AvatarColor:  req.AvatarColor,
		CreatedAt:    time.Now().Unix(),
	}
	if err := s.store.CreateUser(u); err != nil {
		writeError(w, http.StatusConflict, "username already exists")
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

func (s *Server) handleListMedia(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	items, err := s.store.ListMediaForUser(claims.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if items == nil {
		items = []db.MediaItem{}
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleGetMedia(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	id := r.PathValue("id")
	item, err := s.store.GetMediaByID(id, claims.UserID)
	if err != nil || item == nil {
		writeError(w, http.StatusNotFound, "media item not found")
		return
	}
	subs, _ := s.store.ListSubtitles(id)
	writeJSON(w, http.StatusOK, map[string]any{
		"item":      item,
		"subtitles": subs,
	})
}

func (s *Server) handleListLibraries(w http.ResponseWriter, r *http.Request) {
	libs, err := s.store.ListLibraries()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if libs == nil {
		libs = []db.Library{}
	}
	writeJSON(w, http.StatusOK, libs)
}

func (s *Server) handleAddLibrary(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name      string `json:"name"`
		Path      string `json:"path"`
		MediaType string `json:"media_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	absPath, err := filepath.Abs(strings.TrimSpace(req.Path))
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid path")
		return
	}
	stat, err := os.Stat(absPath)
	if err != nil || !stat.IsDir() {
		writeError(w, http.StatusBadRequest, "directory does not exist on server")
		return
	}
	if req.Name == "" {
		req.Name = filepath.Base(absPath)
	}
	if req.MediaType != "movies" && req.MediaType != "shows" && req.MediaType != "mixed" {
		req.MediaType = "mixed"
	}

	lib := db.Library{
		ID:        uuid.NewString(),
		Name:      req.Name,
		Path:      absPath,
		MediaType: req.MediaType,
		CreatedAt: time.Now().Unix(),
	}
	if err := s.store.UpsertLibrary(lib); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	go func() {
		_, _ = s.scanner.ScanAll(context.Background())
	}()
	writeJSON(w, http.StatusCreated, lib)
}

func (s *Server) handleDeleteLibrary(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if err := s.store.DeleteLibrary(id); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleScanLibraries(w http.ResponseWriter, r *http.Request) {
	count, err := s.scanner.ScanAll(r.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"indexed": count})
}

func (s *Server) handleNegotiate(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	var req struct {
		MediaID      string                      `json:"media_id"`
		Capabilities playback.ClientCapabilities `json:"capabilities"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid request")
		return
	}
	item, err := s.store.GetMediaByID(req.MediaID, claims.UserID)
	if err != nil || item == nil {
		writeError(w, http.StatusNotFound, "media item not found")
		return
	}
	subs, _ := s.store.ListSubtitles(item.ID)
	res := s.engine.Negotiate(*item, subs, req.Capabilities, claims.UserID, claims.Username, clientIP(r))
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleDirectPlay(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	item, err := s.store.GetMediaByID(r.PathValue("id"), claims.UserID)
	if err != nil || item == nil {
		http.NotFound(w, r)
		return
	}
	s.engine.ServeDirectPlay(w, r, *item)
}

func (s *Server) handleDirectStream(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	item, err := s.store.GetMediaByID(r.PathValue("id"), claims.UserID)
	if err != nil || item == nil {
		http.NotFound(w, r)
		return
	}
	s.engine.ServeDirectStream(w, r, *item)
}

func (s *Server) handleHLSPlaylist(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	item, err := s.store.GetMediaByID(r.PathValue("id"), claims.UserID)
	if err != nil || item == nil {
		http.NotFound(w, r)
		return
	}
	quality := r.URL.Query().Get("quality")
	s.engine.ServeHLSPlaylist(w, r, *item, r.PathValue("session"), quality)
}

func (s *Server) handleHLSSegment(w http.ResponseWriter, r *http.Request) {
	s.engine.ServeHLSSegment(w, r, r.PathValue("session"), r.PathValue("segment"))
}

func (s *Server) handleSubtitle(w http.ResponseWriter, r *http.Request) {
	subID := strings.TrimSuffix(r.PathValue("subId"), ".vtt")
	sub, err := s.store.GetSubtitleByID(subID)
	if err != nil || sub == nil || sub.MediaID != r.PathValue("mediaId") {
		http.NotFound(w, r)
		return
	}
	playback.ServeSubtitleVTT(w, *sub)
}

func (s *Server) handleSaveProgress(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	var req struct {
		MediaID     string  `json:"media_id"`
		SessionID   string  `json:"session_id"`
		PlayMode    string  `json:"play_mode"`
		Quality     string  `json:"quality"`
		PositionSec float64 `json:"position_sec"`
		DurationSec float64 `json:"duration_sec"`
		Stopped     bool    `json:"stopped"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if err := s.store.SaveWatchProgress(claims.UserID, req.MediaID, req.PositionSec, req.DurationSec); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if req.SessionID != "" {
		if req.Stopped {
			_ = s.store.RemoveActiveStream(req.SessionID)
		} else if item, _ := s.store.GetMediaByID(req.MediaID, claims.UserID); item != nil {
			_ = s.store.UpsertActiveStream(db.ActiveStream{
				ID:         req.SessionID,
				UserID:     claims.UserID,
				Username:   claims.Username,
				MediaID:    req.MediaID,
				MediaTitle: item.Title,
				PlayMode:   req.PlayMode,
				Quality:    req.Quality,
				ClientIP:   clientIP(r),
				StartedAt:  time.Now().Unix(),
				LastPing:   time.Now().Unix(),
			})
		}
	}
	writeJSON(w, http.StatusOK, map[string]bool{"saved": true})
}

func (s *Server) handleGeneratedArtwork(w http.ResponseWriter, r *http.Request) {
	name := filepath.Base(r.PathValue("file"))
	resolved := filepath.Clean(filepath.Join(s.cfg.ArtworkDir, name))
	if !strings.HasPrefix(resolved, s.cfg.ArtworkDir+string(filepath.Separator)) {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	w.Header().Set("Content-Type", "image/svg+xml")
	w.Header().Set("Cache-Control", "public, max-age=86400")
	http.ServeFile(w, r, resolved)
}

func (s *Server) handleSidecarArtwork(w http.ResponseWriter, r *http.Request) {
	reqPath := filepath.Clean(r.URL.Query().Get("path"))
	libs, err := s.store.ListLibraries()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	allowed := false
	for _, lib := range libs {
		if strings.HasPrefix(reqPath, filepath.Clean(lib.Path)+string(filepath.Separator)) {
			allowed = true
			break
		}
	}
	if !allowed {
		http.Error(w, "forbidden", http.StatusForbidden)
		return
	}
	http.ServeFile(w, r, reqPath)
}

func (s *Server) handleSystemStatus(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.collectStatus())
}

func (s *Server) handleInternalTUIStatus(w http.ResponseWriter, r *http.Request) {
	host, _, _ := net.SplitHostPort(r.RemoteAddr)
	if host != "127.0.0.1" && host != "::1" {
		http.Error(w, "loopback only", http.StatusForbidden)
		return
	}
	writeJSON(w, http.StatusOK, s.collectStatus())
}

func (s *Server) collectStatus() map[string]any {
	var mem runtime.MemStats
	runtime.ReadMemStats(&mem)
	streams, _ := s.store.ListActiveStreams()
	if streams == nil {
		streams = []db.ActiveStream{}
	}
	libs, _ := s.store.ListLibraries()
	totalItems := 0
	for _, l := range libs {
		totalItems += l.ItemCount
	}

	return map[string]any{
		"running":        true,
		"version":        config.Version,
		"uptime_sec":     int64(time.Since(s.startedAt).Seconds()),
		"memory_mb":      float64(mem.Alloc) / (1024 * 1024),
		"goroutines":     runtime.NumGoroutine(),
		"hw_accel":       s.engine.HWAccel(),
		"local_url":      fmt.Sprintf("http://localhost:%d", s.cfg.Port),
		"scanning":       s.scanner.IsScanning(),
		"library_count":  len(libs),
		"media_count":    totalItems,
		"active_streams": streams,
		"tunnel":         s.tunnel.Status(),
		"daemon":         daemon.Status(),
	}
}

func (s *Server) handleTunnelEnable(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Token string `json:"token"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	st, err := s.tunnel.Enable(req.Token)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleTunnelDisable(w http.ResponseWriter, r *http.Request) {
	st := s.tunnel.Disable()
	writeJSON(w, http.StatusOK, st)
}

func (s *Server) handleUpdateCheck(w http.ResponseWriter, r *http.Request) {
	res, _, err := updater.CheckLatest()
	if err != nil {
		writeError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleUpdateApply(w http.ResponseWriter, r *http.Request) {
	res, err := updater.SelfUpdate(s.cfg.PIDPath)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handlePublicCatalog(w http.ResponseWriter, r *http.Request) {
	items, err := s.store.ListMediaForUser("")
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if items == nil {
		items = []db.MediaItem{}
	}
	writeJSON(w, http.StatusOK, items)
}

func (s *Server) handleDiscoverTVMaze(w http.ResponseWriter, r *http.Request) {
	feed := s.meta.FetchTVMazeHomeDiscovery(r.Context())
	writeJSON(w, http.StatusOK, feed)
}

func (s *Server) handleDiscoverTVMazeShow(w http.ResponseWriter, r *http.Request) {
	rawID := strings.TrimSpace(r.PathValue("id"))
	showID, err := strconv.Atoi(rawID)
	if err != nil || showID <= 0 {
		writeError(w, http.StatusBadRequest, "invalid show id")
		return
	}
	details, err := s.meta.FetchTVMazeShowDetails(r.Context(), showID)
	if err != nil {
		writeError(w, http.StatusNotFound, "show not found on TVmaze")
		return
	}
	writeJSON(w, http.StatusOK, details)
}

func (s *Server) handleAuthRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Username    string `json:"username"`
		DisplayName string `json:"display_name"`
		Password    string `json:"password"`
		AvatarColor string `json:"avatar_color"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	req.Username = strings.TrimSpace(strings.ToLower(req.Username))
	req.DisplayName = strings.TrimSpace(req.DisplayName)
	if req.Username == "" || req.DisplayName == "" {
		writeError(w, http.StatusBadRequest, "username and display name are required")
		return
	}
	if req.AvatarColor == "" {
		req.AvatarColor = "#e11d48"
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	u := db.User{
		ID:           uuid.NewString(),
		Username:     req.Username,
		DisplayName:  req.DisplayName,
		Role:         "member",
		PasswordHash: hash,
		AvatarColor:  req.AvatarColor,
		CreatedAt:    time.Now().Unix(),
	}
	if err := s.store.CreateUser(u); err != nil {
		writeError(w, http.StatusConflict, "username is already taken")
		return
	}
	tok, err := auth.SignToken(auth.Claims{
		UserID:      u.ID,
		Username:    u.Username,
		DisplayName: u.DisplayName,
		Role:        u.Role,
	}, s.cfg.JWTSecret)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "token error")
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"token": tok, "user": u})
}

func (s *Server) handleListUsers(w http.ResponseWriter, r *http.Request) {
	users, err := s.store.ListUsers()
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, users)
}

func (s *Server) handleUpdateUserRole(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if req.Role != "admin" && req.Role != "member" && req.Role != "guest" {
		writeError(w, http.StatusBadRequest, "invalid role")
		return
	}
	if err := s.store.UpdateUserRole(r.PathValue("id"), req.Role); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
}

func (s *Server) handleDeleteUser(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	targetID := r.PathValue("id")
	if claims.UserID == targetID {
		writeError(w, http.StatusBadRequest, "cannot delete your own active account")
		return
	}
	if err := s.store.DeleteUser(targetID); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleListWatchlist(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	ids, err := s.store.ListWatchlistIDs(claims.UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	if ids == nil {
		ids = []string{}
	}
	writeJSON(w, http.StatusOK, ids)
}

func (s *Server) handleToggleWatchlist(w http.ResponseWriter, r *http.Request) {
	claims := auth.FromContext(r.Context())
	added, err := s.store.ToggleWatchlist(claims.UserID, r.PathValue("id"))
	if err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"in_watchlist": added})
}

func (s *Server) handleTerminateStream(w http.ResponseWriter, r *http.Request) {
	_ = s.store.RemoveActiveStream(r.PathValue("id"))
	writeJSON(w, http.StatusOK, map[string]bool{"terminated": true})
}

func (s *Server) handleGetMetadataSettings(w http.ResponseWriter, r *http.Request) {
	sources := s.cfg.MetadataSources
	if len(sources) == 0 {
		sources = metadata.DefaultSources
	}
	masked := ""
	if len(s.cfg.TMDBAPIKey) > 4 {
		masked = "••••" + s.cfg.TMDBAPIKey[len(s.cfg.TMDBAPIKey)-4:]
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"tmdb_configured": s.cfg.TMDBAPIKey != "",
		"tmdb_masked":     masked,
		"enabled_sources": sources,
		"preferred_lang":  s.cfg.MetadataLang,
	})
}

func (s *Server) handleSaveMetadataSettings(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TMDBKey        *string  `json:"tmdb_key"`
		EnabledSources []string `json:"enabled_sources"`
		PreferredLang  string   `json:"preferred_lang"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if req.TMDBKey != nil {
		s.cfg.TMDBAPIKey = strings.TrimSpace(*req.TMDBKey)
	}
	if len(req.EnabledSources) > 0 {
		s.cfg.MetadataSources = req.EnabledSources
	}
	if req.PreferredLang != "" {
		s.cfg.MetadataLang = req.PreferredLang
	}
	if err := s.cfg.Save(); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	s.handleGetMetadataSettings(w, r)
}

func (s *Server) handleVerifyTMDB(w http.ResponseWriter, r *http.Request) {
	var req struct {
		TMDBKey string `json:"tmdb_key"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	key := strings.TrimSpace(req.TMDBKey)
	if key == "" {
		key = s.cfg.TMDBAPIKey
	}
	if err := s.meta.VerifyTMDB(r.Context(), key); err != nil {
		writeError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]bool{"valid": true})
}

func (s *Server) handleMetadataSearch(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Query     string `json:"query"`
		MediaType string `json:"media_type"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Query) == "" {
		writeError(w, http.StatusBadRequest, "query is required")
		return
	}
	res := s.meta.SearchAll(r.Context(), req.Query, req.MediaType, metadata.ProviderConfig{
		TMDBKey:        s.cfg.TMDBAPIKey,
		EnabledSources: s.cfg.MetadataSources,
		PreferredLang:  s.cfg.MetadataLang,
	})
	if res == nil {
		res = []metadata.SearchResult{}
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handleMetadataApply(w http.ResponseWriter, r *http.Request) {
	var req struct {
		MediaID     string `json:"media_id"`
		Title       string `json:"title"`
		Overview    string `json:"overview"`
		PosterURL   string `json:"poster_url"`
		BackdropURL string `json:"backdrop_url"`
		Genres      string `json:"genres"`
		Year        int    `json:"year"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "invalid payload")
		return
	}
	if err := s.store.UpdateMediaMetadata(req.MediaID, req.Title, req.Overview, req.PosterURL, req.BackdropURL, req.Genres, req.Year); err != nil {
		writeError(w, http.StatusInternalServerError, err.Error())
		return
	}
	claims := auth.FromContext(r.Context())
	item, err := s.store.GetMediaByID(req.MediaID, claims.UserID)
	if err != nil || item == nil {
		writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
		return
	}
	writeJSON(w, http.StatusOK, item)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		next.ServeHTTP(w, r)
	})
}

func clientIP(r *http.Request) string {
	if cf := r.Header.Get("CF-Connecting-IP"); cf != "" {
		return cf
	}
	if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
		return strings.TrimSpace(strings.Split(xff, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}
