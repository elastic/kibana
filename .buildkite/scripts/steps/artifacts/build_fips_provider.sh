#!/usr/bin/env bash

set -euo pipefail

# Builds the OpenSSL FIPS provider natively for this agent's architecture, from the same
# Dockerfile and pinned inputs as BundleFipsProvider, which validates and bundles the result
# instead of building it under emulation (see KBN_FIPS_PROVIDER_ARM64_STEP).

config=src/dev/build/lib/fips_config.ts
read_const() {
  sed -n "/^export const $1 =/,/;/p" "$config" | grep -o "'[^']*'" | tr -d "'"
}
version=$(read_const OPENSSL_FIPS_VERSION)
sha256=$(read_const OPENSSL_FIPS_SOURCE_SHA256)
build_image=$(read_const OPENSSL_FIPS_BUILD_IMAGE)
if [[ -z "$version" || -z "$sha256" || -z "$build_image" ]]; then
  echo "Could not read the OpenSSL FIPS build inputs from $config" >&2
  exit 1
fi

case "$(uname -m)" in
  x86_64) platform=linux/amd64 ;;
  aarch64) platform=linux/arm64 ;;
  *)
    echo "Unsupported architecture $(uname -m)" >&2
    exit 1
    ;;
esac
artifact="fips-provider-${platform/\//-}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp src/dev/build/tasks/fips/resources/Dockerfile src/dev/build/tasks/fips/resources/build_provider.sh "$work/"
curl -fsSL --retry 3 -o "$work/openssl.tar.gz" \
  "https://github.com/openssl/openssl/releases/download/openssl-$version/openssl-$version.tar.gz"
echo "$sha256  $work/openssl.tar.gz" | sha256sum -c -

echo "--- Build OpenSSL FIPS provider for $platform"
docker buildx build --progress plain \
  --platform "$platform" \
  --build-arg "BUILD_IMAGE=$build_image" \
  --build-arg "OPENSSL_VERSION=$version" \
  --build-arg "OPENSSL_SHA256=$sha256" \
  --output "type=local,dest=$work/provider" \
  "$work"

echo "--- Upload OpenSSL FIPS provider"
mkdir -p target
tar -C "$work/provider" -cf "target/$artifact.tar" .
printf 'BUILD_IMAGE=%s\nOPENSSL_VERSION=%s\nOPENSSL_SHA256=%s\n' "$build_image" "$version" "$sha256" \
  > "target/$artifact.inputs"
cd target
buildkite-agent artifact upload "$artifact.tar;$artifact.inputs"
