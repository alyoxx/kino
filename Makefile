.PHONY: web build test clean

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "v1.0.0")
COMMIT  ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "dev")
LDFLAGS := -s -w -X github.com/kino-media/kino/internal/config.Version=$(VERSION) -X github.com/kino-media/kino/internal/config.Commit=$(COMMIT)

web:
	npm ci
	npm run build
	rm -rf web/dist
	cp -r dist web/dist

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o kino ./cmd/kino

clean:
	rm -rf dist web/dist kino
