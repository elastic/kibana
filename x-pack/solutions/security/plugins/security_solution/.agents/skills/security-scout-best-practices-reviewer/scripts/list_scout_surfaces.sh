#!/usr/bin/env bash
# Prints the Security Solution Scout surfaces that exist in the checkout right now, so the
# reviewer reads ground truth instead of a hand-maintained list. Read-only; no network.
#
# Usage: bash <this-script> [repo-root]   (defaults to the enclosing git root)
set -euo pipefail

ROOT="${1:-$(git rev-parse --show-toplevel)}"
SEC="$ROOT/x-pack/solutions/security"
PKG="$SEC/packages/kbn-scout-security/src/playwright"
SS="$SEC/plugins/security_solution/test"

echo "## API services (apiServices.<key>) — $PKG/fixtures/worker/apis"
for f in "$PKG"/fixtures/worker/apis/*.ts; do
  b="$(basename "$f" .ts)"
  [ "$b" = "index" ] && continue
  methods="$(grep -oE '^  [a-zA-Z]+: (async )?\(' "$f" | sed -E 's/^ +//; s/: (async )?\($//' | sort -u | tr '\n' ' ')"
  echo "- $b: ${methods:-<see file>}"
done

echo
echo "## Page objects — $PKG/fixtures/test/page_objects"
ls "$PKG"/fixtures/test/page_objects | sed -E 's/\.ts$//; /^index$/d; s/^/- /'

echo
echo "## Roles (browserAuth.*) — $PKG/fixtures/test/browser_auth/index.ts"
grep -oE '^  (loginAs[A-Za-z0-9]+|loginWithCustomRole)' "$PKG/fixtures/test/browser_auth/index.ts" | sed -E 's/^ +/- /' | sort -u

echo
echo "## Namespaces — $SS/scout (spec count; ui/api sub-dirs)"
for d in "$SS"/scout/*/; do
  n="$(find "$d" -name '*.spec.ts' | wc -l | tr -d ' ')"
  sub="$(find "$d" -mindepth 1 -maxdepth 1 -type d -not -name '.*' -exec basename {} \; | sort | tr '\n' ',' | sed 's/,$//')"
  echo "- $(basename "$d"): $n specs [$sub]"
done

echo
echo "## Other Scout config dirs in the security solution"
find "$SEC" -maxdepth 6 -type d -name 'scout*' -path '*/test/scout*' \
  -not -path '*/node_modules/*' -not -path '*/target/*' \
  | grep -v "^$SS/scout$" | sed "s|^$ROOT/||; s/^/- /" | sort
