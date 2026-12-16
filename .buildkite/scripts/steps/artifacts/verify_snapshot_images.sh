#!/usr/bin/env bash
set -euo pipefail

# Diagnostic only: mirror the snapshot build command, not its upload or release steps.
.buildkite/scripts/bootstrap.sh
source .buildkite/scripts/steps/artifacts/env.sh
[[ "$RELEASE_BUILD" == false ]]

echo "--- Build snapshot artifacts without publishing"
start=$SECONDS
node scripts/build --all-platforms --debug --docker-cross-compile --skip-docker-fips --skip-serverless "${BUILD_ARGS[@]}"
echo "Snapshot build command: $((SECONDS - start)) seconds"

verify_image() {
  local archive=$1 image=$2 arch=$3
  echo "--- Verify $archive"
  # Both architectures share a tag. Load and check one archive at a time.
  docker load --input "$archive" || return 1
  local platform
  platform=$(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$image") || return 1
  if [[ "$platform" != "linux/$arch" ]]; then
    echo "Expected linux/$arch, got $platform"
    return 1
  fi

  # Exercise the real tini entrypoint and bundled Node. Check ELF headers too:
  # binfmt can transparently execute a binary for the wrong architecture.
  docker run --rm --pull=never --network=none --platform "$platform" "$image" \
    /usr/share/kibana/node/default/bin/node -e '
      const fs = require("node:fs");
      const arch = process.argv[1];
      const expected = arch === "arm64" ? 183 : 62;
      const paths = ["/bin/tini", process.execPath];
      if (process.argv[2].includes("-cloud")) {
        paths.push("/opt/filebeat/filebeat", "/opt/metricbeat/metricbeat");
      }
      for (const path of paths) {
        const header = Buffer.alloc(20);
        const fd = fs.openSync(path, "r");
        fs.readSync(fd, header, 0, header.length, 0);
        fs.closeSync(fd);
        if (header.readUInt32BE(0) !== 0x7f454c46 || header.readUInt16LE(18) !== expected) {
          throw new Error(`Wrong ELF architecture for ${path}: expected ${arch}`);
        }
        console.log(`${path}: ${arch}`);
      }
    ' "$arch" "$image"
}

failed=0
contexts=$(mktemp -d)
trap 'rm -rf "$contexts"' EXIT
for flavor in '' -wolfi -cloud -cloud-fips; do
  prefix="target/kibana${flavor}-${FULL_VERSION}"
  namespace=kibana
  if [[ "$flavor" == -cloud* ]]; then namespace=kibana-ci; fi
  image="docker.elastic.co/$namespace/kibana${flavor}:$FULL_VERSION"

  echo "--- Verify packaged Dockerfile for $image"
  dir="$contexts/kibana$flavor"
  mkdir -p "$dir"
  tar -xzf "$prefix-docker-build-context.tar.gz" -C "$dir"
  if ! grep -Eq '^FROM [^ ]+ AS builder$' "$dir/Dockerfile" ||
     ! grep -Eq 'apk --print-arch|rpm --query' "$dir/Dockerfile" ||
     grep -Eq 'BUILDPLATFORM|TARGETARCH' "$dir/Dockerfile"; then
    echo "Unexpected builder or architecture selection in $dir/Dockerfile"
    failed=1
  else
    echo "Packaged Dockerfile uses native architecture detection"
  fi

  for arch in amd64 arm64; do
    if ! verify_image "$prefix-docker-image-$arch.tar.gz" "$image" "$arch"; then
      echo "Verification failed: $image ($arch)"
      failed=1
    fi
  done
done
exit "$failed"
