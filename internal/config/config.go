package config

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
)

var (
	// Version is injected at build time via -ldflags.
	Version   = "v1.0.0"
	Commit    = "dev"
	RepoOwner = "alyoxx"
	RepoName  = "kino"
)

type Config struct {
	Host           string `json:"host"`
	Port           int    `json:"port"`
	DataDir        string `json:"data_dir"`
	DBPath         string `json:"db_path"`
	PIDPath        string `json:"pid_path"`
	LogPath        string `json:"log_path"`
	TranscodeDir   string `json:"transcode_dir"`
	ArtworkDir     string `json:"artwork_dir"`
	JWTSecret      string `json:"jwt_secret"`
	TunnelToken    string `json:"tunnel_token,omitempty"`
	AutoTunnel     bool   `json:"auto_tunnel"`
	HardwareAccel  string   `json:"hardware_accel"`
	MaxTranscodes  int      `json:"max_transcodes"`
	TMDBAPIKey     string   `json:"tmdb_api_key,omitempty"`
	MetadataSources []string `json:"metadata_sources"`
	MetadataLang   string   `json:"metadata_lang"`
}

func DefaultDataDir() string {
	if env := os.Getenv("KINO_DATA_DIR"); env != "" {
		return env
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return filepath.Join(os.TempDir(), "kino")
	}
	switch runtime.GOOS {
	case "darwin":
		return filepath.Join(home, "Library", "Application Support", "Kino")
	case "windows":
		if appData := os.Getenv("AppData"); appData != "" {
			return filepath.Join(appData, "Kino")
		}
		return filepath.Join(home, "AppData", "Roaming", "Kino")
	default:
		if xdg := os.Getenv("XDG_DATA_HOME"); xdg != "" {
			return filepath.Join(xdg, "kino")
		}
		return filepath.Join(home, ".local", "share", "kino")
	}
}

func Load() (*Config, error) {
	dataDir := DefaultDataDir()
	for _, dir := range []string{
		dataDir,
		filepath.Join(dataDir, "transcodes"),
		filepath.Join(dataDir, "artwork"),
	} {
		if err := os.MkdirAll(dir, 0o750); err != nil {
			return nil, err
		}
	}

	cfg := &Config{
		Host:          "0.0.0.0",
		Port:          8096,
		DataDir:       dataDir,
		DBPath:        filepath.Join(dataDir, "kino.db"),
		PIDPath:       filepath.Join(dataDir, "kino.pid"),
		LogPath:       filepath.Join(dataDir, "kino.log"),
		TranscodeDir:  filepath.Join(dataDir, "transcodes"),
		ArtworkDir:    filepath.Join(dataDir, "artwork"),
		HardwareAccel: "auto",
		MaxTranscodes: 4,
	}

	cfgFile := filepath.Join(dataDir, "config.json")
	if raw, err := os.ReadFile(cfgFile); err == nil {
		_ = json.Unmarshal(raw, cfg)
	}

	if envHost := os.Getenv("KINO_HOST"); envHost != "" {
		cfg.Host = envHost
	}
	if envPort := os.Getenv("KINO_PORT"); envPort != "" {
		if p, err := strconv.Atoi(envPort); err == nil && p > 0 && p < 65536 {
			cfg.Port = p
		}
	}
	if envSecret := os.Getenv("KINO_JWT_SECRET"); envSecret != "" {
		cfg.JWTSecret = envSecret
	}
	if envToken := os.Getenv("KINO_TUNNEL_TOKEN"); envToken != "" {
		cfg.TunnelToken = envToken
	}

	if cfg.JWTSecret == "" {
		secretBytes := make([]byte, 32)
		if _, err := rand.Read(secretBytes); err != nil {
			return nil, err
		}
		cfg.JWTSecret = hex.EncodeToString(secretBytes)
		_ = cfg.Save()
	}

	return cfg, nil
}

func (c *Config) Save() error {
	cfgFile := filepath.Join(c.DataDir, "config.json")
	data, err := json.MarshalIndent(c, "", "  ")
	if err != nil {
		return err
	}
	return os.WriteFile(cfgFile, data, 0o600)
}
