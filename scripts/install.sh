#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="${KINO_REPO_OWNER:-alyoxx}"
REPO_NAME="${KINO_REPO_NAME:-kino}"
INSTALL_DIR="${KINO_INSTALL_DIR:-/usr/local/bin}"
BINARY_NAME="kino"

log() { printf "\033[1;35m[kino]\033[0m %s\n" "$1"; }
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
      brew install ffmpeg || true
    elif command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update -qq && sudo apt-get install -y -qq ffmpeg || true
    elif command -v dnf >/dev/null 2>&1; then
      sudo dnf install -y ffmpeg || true
    elif command -v pacman >/dev/null 2>&1; then
      sudo pacman -Sy --noconfirm ffmpeg || true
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

install_binary() {
  local src_bin="$1"
  chmod 0755 "$src_bin"
  if [[ -w "$INSTALL_DIR" ]]; then
    mv "$src_bin" "${INSTALL_DIR}/${BINARY_NAME}"
  else
    sudo mv "$src_bin" "${INSTALL_DIR}/${BINARY_NAME}"
  fi
}

build_from_source() {
  local tmp_dir="$1"
  local repo_url="https://github.com/${REPO_OWNER}/${REPO_NAME}.git"

  if ! command -v git >/dev/null 2>&1; then
    if command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update -qq && sudo apt-get install -y -qq git
    elif [[ "$OS" == "darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install git
    else
      err "git is required to build Kino from source."
    fi
  fi

  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    log "Node.js / npm not found. Installing..."
    if [[ "$OS" == "darwin" ]] && command -v brew >/dev/null 2>&1; then
      brew install node
    elif command -v apt-get >/dev/null 2>&1; then
      sudo apt-get update -qq && sudo apt-get install -y -qq nodejs npm
    else
      err "Node.js 20+ and npm are required to build the Kino web UI."
    fi
  fi

  if ! command -v go >/dev/null 2>&1; then
    log "Go toolchain not found. Installing Go 1.23.6..."
    local go_tar="go1.23.6.${OS}-${ARCH}.tar.gz"
    curl -fsSL "https://go.dev/dl/${go_tar}" -o "${tmp_dir}/${go_tar}"
    tar -C "$tmp_dir" -xzf "${tmp_dir}/${go_tar}"
    export PATH="${tmp_dir}/go/bin:${PATH}"
  fi

  log "Cloning ${REPO_OWNER}/${REPO_NAME} (main)..."
  git clone --depth 1 "$repo_url" "${tmp_dir}/src"

  log "Building web frontend..."
  (
    cd "${tmp_dir}/src"
    npm ci --no-audit --no-fund
    npm run build
    rm -rf web/dist
    cp -r dist web/dist
  )

  log "Compiling Kino static binary..."
  (
    cd "${tmp_dir}/src"
    local commit_hash
    commit_hash="$(git rev-parse --short HEAD 2>/dev/null || echo 'main')"
    CGO_ENABLED=0 go build -trimpath \
      -ldflags="-s -w -X github.com/${REPO_OWNER}/${REPO_NAME}/internal/config.Version=main -X github.com/${REPO_OWNER}/${REPO_NAME}/internal/config.Commit=${commit_hash}" \
      -o "${tmp_dir}/${BINARY_NAME}" ./cmd/kino
  )

  install_binary "${tmp_dir}/${BINARY_NAME}"
  log "Built and installed Kino from source to ${INSTALL_DIR}/${BINARY_NAME}"
}

download_and_verify() {
  local api_url resp http_code body tag asset_name base_url tmp_dir expected actual
  api_url="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest"
  tmp_dir="$(mktemp -d)"
  trap 'rm -rf "$tmp_dir"' EXIT

  log "Checking GitHub Releases for ${REPO_OWNER}/${REPO_NAME}..."
  resp="$(curl -sS -w "\n%{http_code}" "$api_url" || true)"
  http_code="$(printf '%s\n' "$resp" | tail -n1)"
  body="$(printf '%s\n' "$resp" | sed '$d')"

  tag=""
  if [[ "$http_code" == "200" ]]; then
    tag="$(printf '%s' "$body" | grep -m1 '"tag_name"' | sed -E 's/.*"([^"]+)".*/\1/' || true)"
  fi

  if [[ -z "$tag" ]]; then
    log "No published GitHub Release found yet (HTTP ${http_code}). Falling back to building directly from source..."
    build_from_source "$tmp_dir"
    return
  fi

  asset_name="kino-${OS}-${ARCH}"
  base_url="https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${tag}"

  log "Downloading ${asset_name} (${tag})..."
  if ! curl -fsSL "${base_url}/${asset_name}" -o "${tmp_dir}/${BINARY_NAME}" || \
     ! curl -fsSL "${base_url}/checksums.txt" -o "${tmp_dir}/checksums.txt"; then
    log "Release asset ${asset_name} unavailable. Building directly from source..."
    build_from_source "$tmp_dir"
    return
  fi

  expected="$(grep -E "[[:space:]]\*?${asset_name}$" "${tmp_dir}/checksums.txt" | awk '{print $1}')"
  [[ -n "$expected" ]] || err "Checksum missing for ${asset_name}."

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "${tmp_dir}/${BINARY_NAME}" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "${tmp_dir}/${BINARY_NAME}" | awk '{print $1}')"
  fi

  [[ "$actual" == "$expected" ]] || err "SHA256 verification failed! Expected ${expected}, got ${actual}."
  install_binary "${tmp_dir}/${BINARY_NAME}"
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
