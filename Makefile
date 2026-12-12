.PHONY: web build test clean

VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo "v1.0.0")
COMMIT  ?= $(shell git rev-parse --short HEAD 2>/dev/null || echo "dev")
LDFLAGS := -s -w -X github.com/alyoxx/kino/internal/config.Version=$(VERSION) -X github.com/alyoxx/kino/internal/config.Commit=$(COMMIT)

web:
	@if [ -f package-lock.json ]; then npm ci; else npm install; fi
	npm run build
	rm -rf web/dist
	cp -r dist web/dist

build: web
	@if [ ! -f go.sum ]; then go mod tidy; fi
	CGO_ENABLED=0 go build -trimpath -ldflags="$(LDFLAGS)" -o kino ./cmd/kino

clean:
	rm -rf dist web/dist kino
