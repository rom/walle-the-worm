# Walle the Worm. Run "make help" for the targets.
BINARY   ?= bin/walle
VERSION  ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
GO       ?= go
GOFLAGS  ?= -trimpath
LDFLAGS  := -s -w -buildid= -X main.version=$(VERSION)
PLATFORMS ?= linux/amd64 linux/arm64
PORT     ?= 8080

export CGO_ENABLED = 0

.PHONY: all build test test-go test-web vet fmt run dev dist install uninstall certs selinux clean help

all: build ## same as build

build: ## build the static server binary (web client embedded) into bin/walle
	$(GO) build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o $(BINARY) ./cmd/walle

test: vet test-go test-web ## run all tests

test-go: ## Go unit tests (including the sandbox test)
	$(GO) test ./...

test-web: ## game logic tests (needs Node.js 20+; skipped without node)
	@if command -v node >/dev/null; then node --test test/web/*.test.mjs; else echo "node not found: skipping web tests"; fi

vet: ## gofmt check and go vet
	@out=$$(gofmt -l cmd internal web); if [ -n "$$out" ]; then echo "gofmt needed:"; echo "$$out"; exit 1; fi
	$(GO) vet ./...

fmt: ## format the Go code
	gofmt -w cmd internal web

run: build ## build and run on PORT (default 8080) with data in ./data
	./$(BINARY) -port $(PORT) -data-dir data

dev: build ## serve web/ from disk (edit JS/CSS without rebuilding), all levels unlocked
	./$(BINARY) -port $(PORT) -data-dir data -static-dir web -unlock-all -log-level debug

dist: ## release archives for PLATFORMS into dist/
	@rm -rf dist
	@mkdir -p dist
	@set -e; for p in $(PLATFORMS); do \
	  os=$${p%/*}; arch=$${p#*/}; name=walle-$(VERSION)-$$os-$$arch; \
	  mkdir -p dist/$$name; \
	  GOOS=$$os GOARCH=$$arch $(GO) build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o dist/$$name/bin/walle ./cmd/walle; \
	  cp -r README.md LICENSE docs configs deploy scripts dist/$$name/; \
	  tar -C dist -czf dist/$$name.tar.gz $$name; \
	  echo "dist/$$name.tar.gz"; \
	done
	@cd dist && sha256sum *.tar.gz > SHA256SUMS

install: build ## install as a systemd service (needs root; see scripts/install.sh -h)
	scripts/install.sh -b $(BINARY)

uninstall: ## remove the service (keeps configuration and high scores)
	scripts/install.sh -u

certs: ## self-signed development certificate in ./certs
	scripts/gen-selfsigned.sh -o certs localhost

selinux: ## build and load the SELinux policy module (needs root)
	cd deploy/selinux && ./build.sh

clean: ## remove build output
	rm -rf bin dist

help: ## list the targets
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  %-10s %s\n", $$1, $$2}'
