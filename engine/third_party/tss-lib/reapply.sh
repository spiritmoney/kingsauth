#!/usr/bin/env bash
# Rebuilds this trimmed copy of tss-lib from an upstream release:
#
#   ./reapply.sh v2.6.0            # from engine/third_party/tss-lib
#   ./reapply.sh --refresh-patch   # after changing this copy by hand:
#                                  # rewrites kingsauth.patch and
#                                  # kept-files.txt against UPSTREAM
#
# 1. Fetches the release through the Go module proxy, with checksum
#    verification against the checksum database (go mod download refuses
#    a module whose sum does not match).
# 2. Copies only the files in kept-files.txt (the trim), and lists files
#    upstream added to the kept packages, for review.
# 3. Applies kingsauth.patch (every change KingsAuth makes). If a hunk no
#    longer applies, it stops and changes nothing.
# 4. Swaps the new copy in, records the release in UPSTREAM and in
#    engine/go.mod, and builds and tests.
#
# Review the diff of the new release before committing: the protocol code
# is what the auditors look at.
set -euo pipefail
version="${1:?usage: ./reapply.sh <upstream version, such as v2.6.0>}"
here="$(cd "$(dirname "$0")" && pwd)"
engine="$(cd "$here/../.." && pwd)"
module="github.com/KarpelesLab/tss-lib/v2"
meta=(KINGSAUTH.md UPSTREAM kingsauth.patch kept-files.txt reapply.sh)

case "$(go env GOFLAGS) $(go env GOSUMDB) $(go env GONOSUMDB)" in
  *off*|*insecure*) echo "checksum verification looks turned off (GOSUMDB/GOFLAGS); turn it on first" >&2; exit 1 ;;
esac

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

if [ "$version" = --refresh-patch ]; then
  version="$(awk '/^version/{print $2}' "$here/UPSTREAM")"
  (cd "$work" && go mod init kingsauth-reapply >/dev/null 2>&1 && GOFLAGS=-mod=mod go mod download -json "$module@$version") > "$work/info.json"
  dir="$(sed -n 's/^[[:space:]]*"Dir": "\(.*\)",$/\1/p' "$work/info.json")"
  (cd "$here" && find . -type f | sed 's|^\./||' | grep -vxF -e "${meta[0]}" -e "${meta[1]}" -e "${meta[2]}" -e "${meta[3]}" -e "${meta[4]}" | LC_ALL=C sort) > "$work/kept"
  mkdir -p "$work/p/a" "$work/p/b"
  while read -r f; do
    mkdir -p "$work/p/a/$(dirname "$f")" "$work/p/b/$(dirname "$f")"
    [ -f "$dir/$f" ] && cp "$dir/$f" "$work/p/a/$f"
    cp "$here/$f" "$work/p/b/$f"
  done < "$work/kept"
  chmod -R u+w "$work/p"
  (cd "$work/p" && diff -ruN a b || true) | sed -E 's/^((\+\+\+|---) [^\t]*)\t.*/\1/' > "$here/kingsauth.patch"
  cp "$work/kept" "$here/kept-files.txt"
  echo "kingsauth.patch: $(grep -c '^diff' "$here/kingsauth.patch") files changed against $version"
  exit 0
fi

(cd "$work" && go mod init kingsauth-reapply >/dev/null 2>&1 && GOFLAGS=-mod=mod go mod download -json "$module@$version") > "$work/info.json"
dir="$(sed -n 's/^[[:space:]]*"Dir": "\(.*\)",$/\1/p' "$work/info.json")"
sum="$(sed -n 's/^[[:space:]]*"Sum": "\(.*\)",$/\1/p' "$work/info.json")"
commit="$(sed -n 's/^[[:space:]]*"Hash": "\(.*\)",$/\1/p' "$work/info.json")"
[ -d "$dir" ] || { echo "could not fetch $module@$version" >&2; exit 1; }

new="$work/tss-lib"
mkdir -p "$new"
missing=0
while read -r f; do
  [ -z "$f" ] && continue
  if [ -f "$dir/$f" ]; then
    mkdir -p "$new/$(dirname "$f")"
    cp "$dir/$f" "$new/$f"
  else
    echo "gone upstream: $f"; missing=1
  fi
done < "$here/kept-files.txt"
chmod -R u+w "$new"

# Files upstream added to the packages we keep: they may be needed.
for d in $(sed 's|/[^/]*$||' "$here/kept-files.txt" | sort -u); do
  [ -d "$dir/$d" ] || continue
  for f in "$dir/$d"/*; do
    [ -f "$f" ] || continue
    rel="${f#"$dir"/}"
    grep -qxF "$rel" "$here/kept-files.txt" || echo "upstream file left out (check whether it is new): $rel"
  done
done

if ! (cd "$new" && patch -p1 --dry-run --quiet < "$here/kingsauth.patch" >/dev/null); then
  echo "kingsauth.patch does not apply to $version. Nothing was changed. Port the changes by hand (see KINGSAUTH.md)." >&2
  (cd "$new" && patch -p1 --dry-run < "$here/kingsauth.patch") >&2 || true
  exit 1
fi
(cd "$new" && patch -p1 --quiet --no-backup-if-mismatch < "$here/kingsauth.patch")
for m in "${meta[@]}"; do cp "$here/$m" "$new/$m"; done
cat > "$new/UPSTREAM" <<INFO
module  $module
version $version
commit  $commit
source  https://github.com/KarpelesLab/tss-lib (tag $version)
sum     $sum
INFO

old="$work/old"
mv "$here" "$old"
mv "$new" "$here"
(cd "$engine" && go mod edit -require="$module@$version" && go build ./... && go test ./wallet/... && (cd third_party/tss-lib && go test -short ./dklstss)) || {
  echo "build or tests failed with $version; the previous copy is restored" >&2
  rm -rf "$here"; mv "$old" "$here"
  (cd "$engine" && go mod edit -require="$module@$(awk '/^version/{print $2}' "$here/UPSTREAM")")
  exit 1
}
[ "$missing" = 0 ] || echo "some kept files are gone upstream; check the list above"
echo "tss-lib is now $version ($commit). Update KINGSAUTH.md and refresh kingsauth.patch if you changed anything by hand."
