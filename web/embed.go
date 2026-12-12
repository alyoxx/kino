package web

import "embed"

// Dist holds the compiled React + Vite frontend embedded directly into the Kino binary.
//
//go:embed all:dist
var Dist embed.FS
