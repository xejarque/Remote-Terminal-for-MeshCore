#!/usr/bin/env bash
# Copy the BBS client (bbs-core, MIT, from the zephbbs-app repository) into the frontend.
#
#   scripts/firmware/sync_bbs_core.sh [path-to-zephbbs-app]
#
# Edit the files upstream and run this again; do not edit the copies.
set -euo pipefail

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source_repo="${1:-$repo_root/../zephbbs-app}"
package="$source_repo/packages/bbs-core"
target="$repo_root/frontend/src/firmware/bbs/core"

[[ -f "$package/client.ts" ]] || { echo "bbs-core not found in $package" >&2; exit 1; }

mkdir -p "$target"
for name in ansi-art client community doors-view errors game-rules game-view media-preview multipart pages protocol rooms station-meters transport; do
  # Checked upstream with other compiler options (this app forbids unused parameters).
  { echo '// @ts-nocheck: vendored file'; cat "$package/$name.ts"; } > "$target/$name.ts"
done
cp "$source_repo/LICENSE" "$target/LICENSE"
# The pixel font with the icons of its interface
cp "$source_repo/assets/ZephTerm.ttf" "$source_repo/assets/ZephTerm-LICENSE.txt" "$target/"

commit="$(git -C "$source_repo" rev-parse --short HEAD)"
git -C "$source_repo" diff --quiet HEAD -- packages/bbs-core || commit="$commit (with local changes)"
printf 'Copied from zephbbs-app packages/bbs-core at commit %s.\nSee LICENSE. Do not edit: run scripts/firmware/sync_bbs_core.sh.\n' \
  "$commit" > "$target/SOURCE.md"
echo "bbs-core $commit -> $target"
