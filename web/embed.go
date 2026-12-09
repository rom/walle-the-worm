// Package web holds the browser client, embedded into the server binary.
package web

import "embed"

// FS is the web client: HTML, CSS, JavaScript modules and fonts.
//
//go:embed index.html favicon.svg manifest.webmanifest css js fonts
var FS embed.FS
