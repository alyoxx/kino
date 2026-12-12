<div align="center">

<br />

# Kino

### Private cinema, engineered for zero overhead.

A single-binary, ultra-lightweight self-hosted media server written in Go.<br />
Direct Play first. Instant Cloudflare Tunnels. Apple TV-grade web experience.

[Install](#installation) · [Features](#architecture) · [CLI Reference](#cli-reference) · [Build from Source](#build-from-source)

<br />

---

</div>

## Architecture

- **Zero-Overhead Direct Play** — Probing via `ffprobe` and client capability negotiation (`MediaSource.isTypeSupported`) routes native MP4/WebM streams over HTTP `206 Partial Content` with zero CPU transcoding.
- **On-the-Fly Direct Stream & Adaptive HLS** — Incompatible containers (such as MKV with H.264/AAC) remux losslessly via `-c copy` fragmented MP4, falling back to hardware-accelerated HLS (`VAAPI`, `NVENC`, `VideoToolbox`, `QSV`) only when required.
- **Single Static Binary** — Pure-Go SQLite (`modernc.org/sqlite`) with zero CGO dependencies and the React + Tailwind web UI embedded directly via `//go:embed`.
- **Apple TV-Inspired Web Interface** — Deep obsidian dark canvas, frosted glass overlays, per-user Watch Progress across household profiles, custom HTML5/HLS player, and on-the-fly `.srt` to `.vtt` subtitles.
- **Built-in Cloudflare Tunnel** — Expose your server over HTTPS with zero router port-forwarding via `kino tunnel enable`, supporting both instant temporary URLs and authenticated Zero Trust tokens.
- **Native Background Daemon** — Auto-starts on boot with `systemd` (Linux), `launchd` (macOS), or Windows Task Scheduler.
- **Self-Updating CLI & TUI** — Interactive Charmbracelet terminal dashboard (`kino`) plus atomic, SHA256-verified self-upgrades via `kino update`.

---

## Installation

Install Kino, dependencies, and the auto-starting background daemon in a single command:

```bash
curl -fsSL https://raw.githubusercontent.com/kino-media/kino/main/scripts/install.sh | bash
```

Once installed, open **`http://localhost:8096`** to claim your administrator account, or launch the interactive terminal dashboard:

```bash
kino
```

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `kino` / `kino ui` | Launch the full-screen interactive TUI Control Center |
| `kino serve` | Run the HTTP media server in the foreground |
| `kino start` / `stop` / `restart` | Manage the detached background server process |
| `kino service install` | Register and start Kino as a boot-time OS daemon |
| `kino service uninstall` | Stop and remove the OS background daemon |
| `kino service status` | Inspect native daemon status (`systemd` / `launchd` / Windows) |
| `kino tunnel enable` | Start `cloudflared` and output a shareable HTTPS URL |
| `kino tunnel disable` | Stop the active Cloudflare Tunnel |
| `kino tunnel status` | Show current Cloudflare Tunnel mode and URL |
| `kino library add <path>` | Register a local movie/TV folder and run initial `ffprobe` scan |
| `kino scan` | Re-scan all configured libraries for new media & `.srt` subtitles |
| `kino update` | Check GitHub Releases, verify SHA256 checksum, self-replace, and restart |

---

## Build from Source

Requirements: **Go 1.23+**, **Node.js 20+**, and **ffmpeg / ffprobe**.

```bash
git clone https://github.com/kino-media/kino.git
cd kino
make build
./kino
```
