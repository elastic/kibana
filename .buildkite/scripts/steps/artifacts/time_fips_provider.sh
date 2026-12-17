#!/usr/bin/env bash
set -euo pipefail

# Diagnostic only: times the OpenSSL FIPS provider build from BundleFipsProvider on this agent.
# Usage: time_fips_provider.sh <linux/amd64|linux/arm64>...

config=src/dev/build/lib/fips_config.ts
read_const() {
  sed -n "/^export const $1 =/,/;/p" "$config" | grep -o "'[^']*'" | tr -d "'"
}
version=$(read_const OPENSSL_FIPS_VERSION)
sha256=$(read_const OPENSSL_FIPS_SOURCE_SHA256)
build_image=$(read_const OPENSSL_FIPS_BUILD_IMAGE)

echo "--- Agent"
uname -m
nproc
docker version --format 'Docker {{.Server.Version}} {{.Server.Arch}}'
if docker buildx version; then
  build=(docker buildx build)
else
  build=(env DOCKER_BUILDKIT=1 docker build)
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp src/dev/build/tasks/fips/resources/Dockerfile src/dev/build/tasks/fips/resources/build_provider.sh "$work/"
curl -fsSL --retry 3 -o "$work/openssl.tar.gz" \
  "https://github.com/openssl/openssl/releases/download/openssl-$version/openssl-$version.tar.gz"
echo "$sha256  $work/openssl.tar.gz" | sha256sum -c -

if [[ "$*" == *linux/arm64* && "$(uname -m)" != aarch64 && ! -e /proc/sys/fs/binfmt_misc/qemu-aarch64 ]]; then
  docker run --privileged --rm tonistiigi/binfmt --install arm64
fi

for platform in "$@"; do
  echo "--- Build provider for $platform"
  docker pull --quiet --platform "$platform" "$build_image"
  start=$SECONDS
  "${build[@]}" --no-cache --progress plain \
    --platform "$platform" \
    --build-arg "BUILD_IMAGE=$build_image" \
    --build-arg "OPENSSL_VERSION=$version" \
    --build-arg "OPENSSL_SHA256=$sha256" \
    --output "type=local,dest=$work/out-${platform#linux/}" \
    "$work"
  elapsed=$((SECONDS - start))

  module="$work/out-${platform#linux/}/modules/fips.so"
  machine=$(od -An -t u2 -j 18 -N 2 "$module" | tr -d ' ')
  echo "Provider for $platform: ${elapsed}s, ELF e_machine $machine, sha512 $(sha512sum "$module" | cut -c1-16)"
  buildkite-agent annotate --append --context fips-timing --style info \
    "- \`$platform\` on \`$(uname -m)\` with $(nproc) CPUs: **${elapsed}s** (e_machine $machine)"$'\n'
done
