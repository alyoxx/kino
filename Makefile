.PHONY: web build test clean

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "v1.0.0")
COMMIT  ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "dev")
LDFLAGS := -s -w -X github.com/alyoxx/kino/internal/config.Version=$(VERSION) -X github.com/alyoxx/kino/internal/config.Commit=$(COMMIT)
GO_VER  := 1.23.6

web:
	@if [ -f package-lock.json ]; then \
		npm ci --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund; \
	else \
		npm install --no-audit --no-fund || npm install --legacy-peer-deps --no-audit --no-fund; \
	fi
	npm run build
	rm -rf web/dist
	cp -r dist web/dist

build: web
	@GO_BIN="$$(command -v go 2>/dev/null || true)"; \
	if [ -z "$$GO_BIN" ] && [ -x ".kino-build/go/bin/go" ]; then \
		GO_BIN="$(CURDIR)/.kino-build/go/bin/go"; \
	fi; \
	if [ -z "$$GO_BIN" ]; then \
		OS="$$(uname -s | tr '[:upper:]' '[:lower:]')"; \
		ARCH_RAW="$$(uname -m)"; \
		case "$$ARCH_RAW" in \
			x86_64|amd64) ARCH="amd64" ;; \
			arm64|aarch64) ARCH="arm64" ;; \
			*) echo "Unsupported architecture: $$ARCH_RAW" >&2; exit 1 ;; \
		esac; \
		echo "[kino] Go toolchain not found. Downloading portable Go $(GO_VER) ($$OS-$$ARCH)..."; \
		mkdir -p .kino-build; \
		curl -fsSL "https://go.dev/dl/go$(GO_VER).$${OS}-$${ARCH}.tar.gz" -o .kino-build/go.tar.gz; \
		tar -C .kino-build -xzf .kino-build/go.tar.gz; \
		rm -f .kino-build/go.tar.gz; \
		GO_BIN="$(CURDIR)/.kino-build/go/bin/go"; \
	fi; \
	export PATH="$$(dirname "$$GO_BIN"):$$PATH"; \
	if [ ! -f go.sum ]; then "$$GO_BIN" mod tidy; fi; \
	CGO_ENABLED=0 "$$GO_BIN" build -trimpath -ldflags="$(LDFLAGS)" -o kino ./cmd/kino

clean:
	rm -rf dist web/dist kino .kino-build
