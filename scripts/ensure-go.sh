# Source this file (". scripts/ensure-go.sh") before a build that needs Go.
# When the machine has Go 1.25 or later, it does nothing. When it has no Go, or
# an older one (a hosting build image, say), it fetches the official toolchain
# from the Go module proxy, the same place the go command fetches it from, into
# a cache folder, and puts it on PATH for this shell.
need=1.25
have="$(go env GOVERSION 2>/dev/null | sed 's/^go//' || true)"
if [ -n "$have" ] && [ "$(printf '%s\n%s\n' "$need" "$have" | sort -V | head -n1)" = "$need" ]; then
  return 0 2>/dev/null || exit 0
fi
version="${KINGSAUTH_GO_VERSION:-1.25.0}"
os="$(uname -s | tr '[:upper:]' '[:lower:]')"
case "$(uname -m)" in x86_64|amd64) arch=amd64 ;; aarch64|arm64) arch=arm64 ;; *) echo "ensure-go: no Go build for $(uname -m)" >&2; return 1 2>/dev/null || exit 1 ;; esac
cache="${KINGSAUTH_GO_CACHE:-${HOME:-/tmp}/.cache/kingsauth-go}"
dir="$cache/go$version"
if [ ! -x "$dir/bin/go" ]; then
  echo "ensure-go: Go $need or later was not found (have: ${have:-none}); fetching Go $version"
  mkdir -p "$cache"
  tmp="$(mktemp -d)"
  curl -fsSL "https://proxy.golang.org/golang.org/toolchain/@v/v0.0.1-go$version.$os-$arch.zip" -o "$tmp/go.zip" || { echo "ensure-go: download failed" >&2; return 1 2>/dev/null || exit 1; }
  unzip -q "$tmp/go.zip" -d "$tmp/x" && rm -rf "$dir" && mv "$tmp/x/golang.org/toolchain@v0.0.1-go$version.$os-$arch" "$dir" && chmod -R u+rwX "$dir"
  rm -rf "$tmp"
fi
export GOROOT="$dir" PATH="$dir/bin:$PATH" GOTOOLCHAIN=local
