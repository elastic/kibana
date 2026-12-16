#!/usr/bin/env bash
# Sparse-checkout the Kibana Fleet plugin at the version an SDH reports.
#
# Usage: checkout_kibana_version.sh <version> <dest>
#   <version>  e.g. 9.5.5 (a leading "v" is accepted)
#   <dest>     directory to create; reused if it already holds a checkout
#
# Independent of the repository it is run from (it clones elastic/kibana itself), so it works the
# same locally and on a CI runner. Tries tag v<version>, then branch <major>.<minor>, then main,
# and prints which ref was used so the report can say so.
set -euo pipefail

version="${1:-}"
dest="${2:-}"
version="${version#v}"

if [[ -z "$version" || -z "$dest" ]]; then
  echo "usage: $0 <version> <dest>" >&2
  exit 2
fi
if ! [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[A-Za-z0-9.]+)?$ ]]; then
  echo "refusing version '$version': expected MAJOR.MINOR.PATCH" >&2
  exit 2
fi

repo_url="https://github.com/elastic/kibana.git"
major_minor="${version%.*}"
# 9.x keeps Fleet under platform/plugins/shared; older lines used x-pack/plugins/fleet.
sparse_paths=(x-pack/platform/plugins/shared/fleet x-pack/plugins/fleet)

if [[ -d "$dest/.git" ]]; then
  echo "ref_used=$(git -C "$dest" describe --tags --always)"
else
  mkdir -p "$(dirname "$dest")"
  cloned=""
  for ref in "v$version" "$major_minor" "main"; do
    if git clone --quiet --depth=1 --filter=blob:none --sparse --branch "$ref" "$repo_url" "$dest" 2>/dev/null; then
      cloned="$ref"
      break
    fi
    rm -rf "$dest"
  done
  if [[ -z "$cloned" ]]; then
    echo "could not clone any of v$version, $major_minor, main" >&2
    exit 1
  fi
  git -C "$dest" sparse-checkout set --cone "${sparse_paths[@]}"
  echo "ref_used=$cloned"
  if [[ "$cloned" != "v$version" ]]; then
    echo "warning=exact tag v$version not found; code may differ from the customer's build" >&2
  fi
fi

for path in "${sparse_paths[@]}"; do
  if [[ -d "$dest/$path" ]]; then
    echo "fleet_dir=$dest/$path"
  fi
done
