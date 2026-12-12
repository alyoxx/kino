package updater

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"time"

	"github.com/kino-media/kino/internal/config"
	"github.com/kino-media/kino/internal/daemon"
)

type ReleaseInfo struct {
	TagName     string         `json:"tag_name"`
	HTMLURL     string         `json:"html_url"`
	PublishedAt string         `json:"published_at"`
	Body        string         `json:"body"`
	Assets      []ReleaseAsset `json:"assets"`
}

type ReleaseAsset struct {
	Name               string `json:"name"`
	BrowserDownloadURL string `json:"browser_download_url"`
	Size               int64  `json:"size"`
}

type CheckResult struct {
	CurrentVersion string `json:"current_version"`
	LatestVersion  string `json:"latest_version"`
	UpdateAvail    bool   `json:"update_available"`
	ReleaseURL     string `json:"release_url"`
	AssetName      string `json:"asset_name,omitempty"`
}

func CheckLatest() (*CheckResult, *ReleaseInfo, error) {
	url := fmt.Sprintf("https://api.github.com/repos/%s/%s/releases/latest", config.RepoOwner, config.RepoName)
	client := &http.Client{Timeout: 15 * time.Second}
	req, err := http.NewRequest(http.MethodGet, url, nil)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("User-Agent", "kino-updater/"+config.Version)
	req.Header.Set("Accept", "application/vnd.github+json")

	resp, err := client.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("github api returned status %d", resp.StatusCode)
	}

	var rel ReleaseInfo
	if err := json.NewDecoder(resp.Body).Decode(&rel); err != nil {
		return nil, nil, err
	}

	assetName := expectedAssetName()
	avail := compareSemver(rel.TagName, config.Version) > 0
	return &CheckResult{
		CurrentVersion: config.Version,
		LatestVersion:  rel.TagName,
		UpdateAvail:    avail,
		ReleaseURL:     rel.HTMLURL,
		AssetName:      assetName,
	}, &rel, nil
}

func SelfUpdate(pidPath string) (*CheckResult, error) {
	check, rel, err := CheckLatest()
	if err != nil {
		return nil, err
	}
	if !check.UpdateAvail {
		return check, nil
	}

	var binAsset, checksumAsset *ReleaseAsset
	for i := range rel.Assets {
		a := &rel.Assets[i]
		if a.Name == check.AssetName {
			binAsset = a
		}
		if a.Name == "checksums.txt" {
			checksumAsset = a
		}
	}
	if binAsset == nil {
		return nil, fmt.Errorf("no release asset matching %s", check.AssetName)
	}
	if checksumAsset == nil {
		return nil, errors.New("release missing checksums.txt verification manifest")
	}

	checksums, err := downloadText(checksumAsset.BrowserDownloadURL)
	if err != nil {
		return nil, fmt.Errorf("failed to download checksums.txt: %w", err)
	}
	expectedHash := findChecksum(checksums, binAsset.Name)
	if expectedHash == "" {
		return nil, fmt.Errorf("checksum entry missing for %s", binAsset.Name)
	}

	exePath, err := os.Executable()
	if err != nil {
		return nil, err
	}
	exePath, _ = filepath.EvalSymlinks(exePath)

	tmpFile := filepath.Join(filepath.Dir(exePath), fmt.Sprintf(".kino-update-%d.tmp", time.Now().UnixNano()))
	actualHash, err := downloadAndHash(binAsset.BrowserDownloadURL, tmpFile)
	if err != nil {
		_ = os.Remove(tmpFile)
		return nil, err
	}

	if !strings.EqualFold(actualHash, expectedHash) {
		_ = os.Remove(tmpFile)
		return nil, fmt.Errorf("sha256 mismatch: expected %s, got %s", expectedHash, actualHash)
	}

	if err := os.Chmod(tmpFile, 0o755); err != nil {
		_ = os.Remove(tmpFile)
		return nil, err
	}

	if runtime.GOOS == "windows" {
		backup := exePath + ".old"
		_ = os.Remove(backup)
		if err := os.Rename(exePath, backup); err != nil {
			_ = os.Remove(tmpFile)
			return nil, err
		}
	}

	if err := os.Rename(tmpFile, exePath); err != nil {
		_ = os.Remove(tmpFile)
		return nil, fmt.Errorf("atomic binary replace failed (try running with sudo): %w", err)
	}

	// Restart background daemon or detached server if it was running.
	svc := daemon.Status()
	if svc.Installed && svc.Running {
		_, _ = daemon.Install()
	} else if _, alive := daemon.ReadRunningPID(pidPath); alive {
		_ = daemon.StopProcess(pidPath)
		_, _ = daemon.StartDetached(pidPath, filepath.Join(filepath.Dir(pidPath), "kino.log"))
	}

	return check, nil
}

func expectedAssetName() string {
	name := fmt.Sprintf("kino-%s-%s", runtime.GOOS, runtime.GOARCH)
	if runtime.GOOS == "windows" {
		name += ".exe"
	}
	return name
}

func downloadText(url string) (string, error) {
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("http %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	return string(raw), err
}

func downloadAndHash(url, dest string) (string, error) {
	client := &http.Client{Timeout: 5 * time.Minute}
	resp, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("download failed with status %d", resp.StatusCode)
	}

	out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return "", err
	}
	defer out.Close()

	hasher := sha256.New()
	if _, err := io.Copy(io.MultiWriter(out, hasher), resp.Body); err != nil {
		return "", err
	}
	return hex.EncodeToString(hasher.Sum(nil)), nil
}

func findChecksum(manifest, assetName string) string {
	for _, line := range strings.Split(manifest, "\n") {
		fields := strings.Fields(line)
		if len(fields) >= 2 {
			target := strings.TrimPrefix(fields[1], "*")
			if target == assetName || filepath.Base(target) == assetName {
				return fields[0]
			}
		}
	}
	return ""
}

func compareSemver(a, b string) int {
	pa := parseSemver(a)
	pb := parseSemver(b)
	for i := 0; i < 3; i++ {
		if pa[i] > pb[i] {
			return 1
		}
		if pa[i] < pb[i] {
			return -1
		}
	}
	return 0
}

func parseSemver(v string) [3]int {
	v = strings.TrimPrefix(strings.TrimSpace(v), "v")
	if idx := strings.IndexByte(v, '-'); idx >= 0 {
		v = v[:idx]
	}
	parts := strings.Split(v, ".")
	var out [3]int
	for i := 0; i < 3 && i < len(parts); i++ {
		out[i], _ = strconv.Atoi(parts[i])
	}
	return out
}
