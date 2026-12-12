#!/usr/bin/env bash
set -euo pipefail

REPO_OWNER="${KINO_REPO_OWNER:-alyoxx}"
REPO_NAME="${KINO_REPO_NAME:-kino}"
INSTALL_DIR="${KINO_INSTALL_DIR:-/usr/local/bin}"
BINARY_NAME="kino"
NODE_FALLBACK_VERSION="v22.14.0"
GO_FALLBACK_VERSION="1.23.6"
KINO_TMP_DIR=""

log() { printf "\033[1;35m[kino]\033[0m %s\n" "$1"; }
err() { printf "\033[1;31m[error]\033[0m %s\n" "$1" >&2; exit 1; }

cleanup() {
  if [[ -n "${KINO_TMP_DIR:-}" && -d "${KINO_TMP_DIR}" ]]; then
    rm -rf "${KINO_TMP_DIR}"
  fi
}
trap cleanup EXIT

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
    x86_64|amd64)
      ARCH="amd64"
      NODE_ARCH="x64"
      ;;
    arm64|aarch64)
      ARCH="arm64"
      NODE_ARCH="arm64"
      ;;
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
      sudo mkdir -p --mode=0755 /usr/share/keyrings || true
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
  if [[ ! -d "$INSTALL_DIR" ]]; then
    if mkdir -p "$INSTALL_DIR" 2>/dev/null; then
      :
    else
      sudo mkdir -p "$INSTALL_DIR"
    fi
  fi
  if [[ -w "$INSTALL_DIR" ]]; then
    mv "$src_bin" "${INSTALL_DIR}/${BINARY_NAME}"
  else
    sudo mv "$src_bin" "${INSTALL_DIR}/${BINARY_NAME}"
  fi
}

node_version_ok() {
  if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    return 1
  fi
  local ver major minor
  ver="$(node -v 2>/dev/null | sed 's/^v//')"
  major="${ver%%.*}"
  minor="${ver#*.}"
  minor="${minor%%.*}"
  if [[ -z "$major" || -z "$minor" ]]; then
    return 1
  fi
  if (( major == 20 && minor >= 19 )) || (( major == 22 && minor >= 12 )) || (( major >= 23 )); then
    return 0
  fi
  return 1
}

ensure_node() {
  if node_version_ok; then
    return 0
  fi
  log "Downloading portable Node.js ${NODE_FALLBACK_VERSION} (${OS}-${NODE_ARCH})..."
  local node_slug="node-${NODE_FALLBACK_VERSION}-${OS}-${NODE_ARCH}"
  local node_tar="${node_slug}.tar.gz"
  curl -fsSL "https://nodejs.org/dist/${NODE_FALLBACK_VERSION}/${node_tar}" -o "${KINO_TMP_DIR}/${node_tar}"
  tar -C "$KINO_TMP_DIR" -xzf "${KINO_TMP_DIR}/${node_tar}"
  export PATH="${KINO_TMP_DIR}/${node_slug}/bin:${PATH}"
}

ensure_go() {
  if command -v go >/dev/null 2>&1; then
    return 0
  fi
  log "Go toolchain not found. Downloading portable Go ${GO_FALLBACK_VERSION}..."
  local go_tar="go${GO_FALLBACK_VERSION}.${OS}-${ARCH}.tar.gz"
  curl -fsSL "https://go.dev/dl/${go_tar}" -o "${KINO_TMP_DIR}/${go_tar}"
  tar -C "$KINO_TMP_DIR" -xzf "${KINO_TMP_DIR}/${go_tar}"
  export PATH="${KINO_TMP_DIR}/go/bin:${PATH}"
}

fetch_source() {
  local src_dir="${KINO_TMP_DIR}/src"
  local repo_url="https://github.com/${REPO_OWNER}/${REPO_NAME}.git"
  local archive_url="https://github.com/${REPO_OWNER}/${REPO_NAME}/archive/refs/heads/main.tar.gz"

  if command -v git >/dev/null 2>&1; then
    log "Cloning ${REPO_OWNER}/${REPO_NAME} (main)..."
    git clone --depth 1 "$repo_url" "$src_dir"
    return 0
  fi

  log "Downloading ${REPO_OWNER}/${REPO_NAME} source archive..."
  mkdir -p "$src_dir"
  curl -fsSL "$archive_url" -o "${KINO_TMP_DIR}/src.tar.gz"
  tar -C "$src_dir" --strip-components=1 -xzf "${KINO_TMP_DIR}/src.tar.gz"
}

build_from_source() {
  local src_dir="${KINO_TMP_DIR}/src"
  local commit_hash="main"

  ensure_node
  ensure_go
  fetch_source

  log "Building web frontend..."
  (
    cd "$src_dir"
    if [[ -f package-lock.json ]]; then
      npm ci --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund
    else
      npm install --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund
    fi
    npm run build
    rm -rf web/dist
    cp -r dist web/dist
  )

  log "Compiling Kino static binary..."
  (
    cd "$src_dir"
    if [[ ! -f go.sum ]]; then
      go mod tidy
    fi
    if command -v git >/dev/null 2>&1 && [[ -d .git ]]; then
      commit_hash="$(git rev-parse --short HEAD 2>/dev/null || echo 'main')"
    fi
    CGO_ENABLED=0 go build -trimpath \
      -ldflags="-s -w -X github.com/${REPO_OWNER}/${REPO_NAME}/internal/config.Version=main -X github.com/${REPO_OWNER}/${REPO_NAME}/internal/config.Commit=${commit_hash}" \
      -o "${KINO_TMP_DIR}/${BINARY_NAME}" ./cmd/kino
  )

  install_binary "${KINO_TMP_DIR}/${BINARY_NAME}"
  log "Built and installed Kino from source to ${INSTALL_DIR}/${BINARY_NAME}"
}

download_and_verify() {
  local api_url resp http_code body tag asset_name base_url expected actual
  api_url="https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/releases/latest"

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
    build_from_source
    return
  fi

  asset_name="kino-${OS}-${ARCH}"
  base_url="https://github.com/${REPO_OWNER}/${REPO_NAME}/releases/download/${tag}"

  log "Downloading ${asset_name} (${tag})..."
  if ! curl -fsSL "${base_url}/${asset_name}" -o "${KINO_TMP_DIR}/${BINARY_NAME}" || \
     ! curl -fsSL "${base_url}/checksums.txt" -o "${KINO_TMP_DIR}/checksums.txt"; then
    log "Release asset ${asset_name} unavailable. Building directly from source..."
    build_from_source
    return
  fi

  expected="$(grep -E "[[:space:]]\*?${asset_name}$" "${KINO_TMP_DIR}/checksums.txt" | awk '{print $1}')"
  [[ -n "$expected" ]] || err "Checksum missing for ${asset_name}."

  if command -v sha256sum >/dev/null 2>&1; then
    actual="$(sha256sum "${KINO_TMP_DIR}/${BINARY_NAME}" | awk '{print $1}')"
  else
    actual="$(shasum -a 256 "${KINO_TMP_DIR}/${BINARY_NAME}" | awk '{print $1}')"
  fi

  [[ "$actual" == "$expected" ]] || err "SHA256 verification failed! Expected ${expected}, got ${actual}."
  install_binary "${KINO_TMP_DIR}/${BINARY_NAME}"
  log "Installed Kino ${tag} to ${INSTALL_DIR}/${BINARY_NAME}"
}

main() {
  KINO_TMP_DIR="$(mktemp -d)"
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
