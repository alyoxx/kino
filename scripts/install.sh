#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="${KINO_REPO_OWNER:-kino-media}"
REPO_NAME="${KINO_REPO_NAME:-kino}"
INSTALL_DIR="${KINO_INSTALL_DIR:-/usr/local/bin}"
BINARY_NAME="kino"

log() { printf "\033[1;33m[kino]\033[0m %s\n" "$1"; }
err() { printf "\033[1;31m[error]\033[0m %s\n" "$1" >&2; exit 1; }

detect_platform() {
  local raw_os raw_arch
  raw_os="$(uname -s | tr '[:upper:]' '[:lower:]')"
  raw_arch="$(uname -m)"

  case "$raw_os" in
    linux)  OS="linux" ;;
    darwin) OS="darwin" ;;
    *) err "Unsupported operating system: $raw_os" ;;
  esac

  case "$raw_arch" in
    x86_64|amd64) ARCH="amd64" ;;
    arm64|aarch64) ARCH="arm64" ;;
    *) err "Unsupported architecture: $raw_arch" ;;
  esac
}

install_dependencies() {
  if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
    log "ffmpeg/ffprobe not found. Attempting to install..."
    if [[ "$OS" == "darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install ffmpeg
    elif command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg
    elif command -v dnf >/dev/null 2>&1; then
      sudo dnf install -y ffmpeg
    elif command -v pacman >/dev/null 2>&1; then
      sudo pacman -Sy --noconfirm ffmpeg
    else
      log "Warning: please install ffmpeg manually for metadata probing and transcoding."
    fi
  fi

  if ! command -v cloudflared >/dev/null 2>&1; then
    log "cloudflared not found. Attempting optional install for remote tunnel support..."
    if [[ "$OS" == "darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install cloudflared || true
    elif command -v apt-get >/dev/null 2>&1; then
      sudo mkdir -p --mode=0755 /usr/share/keyrings
      curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null || true
      echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null || true
      sudo apt-get update -qq && sudo apt-get install -y -qq cloudflared || true
    else
      log "Optional: install cloudflared manually if you plan to use 'kino tunnel enable'."
    fi
  fi
}

download_and_verify() {
  local api_url tag asset_name base_url tmp_dir sha_cmd expected actual
  api_url="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest"
  log "Fetching latest release metadata from ${REPO_OWNER}/${REPO_NAME}..."
  tag="$(curl -fsSL "$api_url" | grep -m1 '"tag_name"' | sed -E 's/.*"([^"]+)".*/\1/')"
  [[ -n "$tag" ]] || err "Unable to resolve latest release tag from GitHub."

  asset_name="kino-${OS}-${ARCH}"
  base_url="https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${tag}"
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT

  log "Downloading ${asset_name} (${tag})..."
  curl -fsSL "${base_url}/${asset_name}" -o "${tmp_dir}/${BINARY_NAME}"
  curl -fsSL "${base_url}/checksums.txt" -o "${tmp_dir}/checksums.txt"

  expected="$(grep -E "[[:space:]]\*?${asset_name}$" "${tmp_dir}/checksums.txt" | awk '{print $1}')"
  [[ -n "$expected" ]] || err "Checksum missing for ${asset_name}."

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "${tmp_dir}/${BINARY_NAME}" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "${tmp_dir}/${BINARY_NAME}" | awk '{print $1}')"
  fi

  [[ "$actual" == "$expected" ]] || err "SHA256 verification failed! Expected ${expected}, got ${actual}."
  chmod 0755 "${tmp_dir}/${BINARY_NAME}"

  if [[ -w "$INSTALL_DIR" ]]; then
    mv "${tmp_dir}/${BINARY_NAME}" "${INSTALL_DIR}/${BINARY_NAME}"
  else
    sudo mv "${tmp_dir}/${BINARY_NAME}" "${INSTALL_DIR}/${BINARY_NAME}"
  fi
  log "Installed Kino ${tag} to ${INSTALL_DIR}/${BINARY_NAME}"
}

main() {
  detect_platform
  install_dependencies
  download_and_verify

  log "Registering and starting background system service..."
  "${INSTALL_DIR}/${BINARY_NAME}" service install || log "Run '${BINARY_NAME} service install' manually if running without systemd/launchd."

  printf "\n"
  log "Kino is ready."
  log "Web UI: http://localhost:8096"
  log "TUI Control Center: run 'kino'"
}

main "$@"
