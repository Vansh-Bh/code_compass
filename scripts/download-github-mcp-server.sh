#!/usr/bin/env bash
# Downloads the official GitHub MCP server binary for this platform, verifies
# its checksum, and extracts it into ./bin so the app can spawn it over stdio.
#
# Without this script the client falls back to:
#   docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN ghcr.io/github/github-mcp-server
#
# Usage:  scripts/download-github-mcp-server.sh   (GitHub PAT optional)
set -euo pipefail

cd "$(dirname "$0")/.."

REPO="github/github-mcp-server"
VERSION="${GITHUB_MCP_VERSION:-$(curl -fsSL "https://api.github.com/repos/$REPO/releases/latest" | sed -n 's/.*"tag_name": *"\([^"]*\)".*/\1/p')}"
NUMBER="${VERSION#v}"

OS="$(uname -s)"
ARCH="$(uname -m)"
case "$OS-$ARCH" in
  Linux-x86_64)  PLATFORM="Linux_x86_64" ;;
  Linux-aarch64|Linux-arm64) PLATFORM="Linux_arm64" ;;
  Linux-i386|Linux-i686) PLATFORM="Linux_i386" ;;
  Darwin-x86_64) PLATFORM="Darwin_x86_64" ;;
  Darwin-arm64)  PLATFORM="Darwin_arm64" ;;
  *) echo "Unsupported platform: $OS-$ARCH" >&2; exit 1 ;;
esac

ARCHIVE="github-mcp-server_${PLATFORM}.tar.gz"
CHECKSUMS="github-mcp-server_${NUMBER}_checksums.txt"
BASE="https://github.com/$REPO/releases/download/$VERSION"

echo "==> Downloading GitHub MCP Server $VERSION ($PLATFORM) into ./bin"

# The release-assets CDN occasionally resets idle-ish transfers; retry them.
RETRIES=(--retry 5 --retry-delay 2 --retry-all-errors)

mkdir -p bin
curl -fsSL "${RETRIES[@]}" -o "bin/$ARCHIVE" "$BASE/$ARCHIVE"
curl -fsSL "${RETRIES[@]}" -o "bin/$CHECKSUMS" "$BASE/$CHECKSUMS"

# Verify the download against the published sha256 checksums.
(cd bin && grep -F "$ARCHIVE" "$CHECKSUMS" | sha256sum -c - >/dev/null)
rm -f "bin/$CHECKSUMS"

tar -xzf "bin/$ARCHIVE" -C bin
rm -f "bin/$ARCHIVE"
chmod +x bin/github-mcp-server
rm -f bin/LICENSE bin/README.md

echo "==> Done: $(cd bin && pwd)/github-mcp-server v${NUMBER}"
"$(pwd)/bin/github-mcp-server" --help | head -2