#!/bin/bash

set -euo pipefail

source .buildkite/scripts/common/util.sh

ELASTICSEARCH_REF="${ELASTICSEARCH_REF:-$(buildkite-agent meta-data get ELASTICSEARCH_REF --default '')}"
if [[ ! "$ELASTICSEARCH_REF" =~ ^[A-Za-z0-9_][A-Za-z0-9._/-]*$ ]]; then
  echo "ELASTICSEARCH_REF must be a branch, refs/pull/<number>/head or commit SHA, got: '$ELASTICSEARCH_REF'"
  exit 1
fi

KIBANA_VERSION="$(jq -r .version package.json)"

echo "--- Cloning Elasticsearch at $ELASTICSEARCH_REF"
cd ..
rm -rf elasticsearch
mkdir elasticsearch
cd elasticsearch

git init --quiet
git remote add origin https://github.com/elastic/elasticsearch.git
git fetch --depth 1 origin "$ELASTICSEARCH_REF"
git checkout --quiet FETCH_HEAD
ELASTICSEARCH_GIT_COMMIT="$(git rev-parse HEAD)"

source "$BUILDKITE_BUILD_CHECKOUT_PATH/.buildkite/scripts/steps/es_snapshots/es_build_env.sh"

echo "--- Build Elasticsearch"
./gradlew :distribution:archives:linux-tar:assemble \
  -x :distribution:tools:server-launcher:nativeImageLinuxX64 \
  -x :distribution:tools:server-launcher:nativeImageLinuxAarch64 \
  --parallel

echo "--- Upload Elasticsearch archive"
cd distribution/archives/linux-tar/build/distributions
ES_ARCHIVE="$(ls elasticsearch-*-linux-x86_64.tar.gz)"
mv "$ES_ARCHIVE" es-custom-snapshot.tar.gz

upload_tmp_artifact "$(pwd)/es-custom-snapshot.tar.gz" es-custom-snapshot.tar.gz "$BUILDKITE_BUILD_ID" &
GCS_UPLOAD_PID=$!
buildkite-agent artifact upload es-custom-snapshot.tar.gz
wait "$GCS_UPLOAD_PID"

VERSION_WARNING=""
if [[ "$ES_ARCHIVE" != "elasticsearch-$KIBANA_VERSION-SNAPSHOT-linux-x86_64.tar.gz" ]]; then
  VERSION_WARNING="
  :warning: Kibana expects Elasticsearch \`$KIBANA_VERSION-SNAPSHOT\`; tests will run this archive in its place."
fi

cat << EOF | buildkite-agent annotate --style "info" --context es-custom-snapshot
  Testing against a custom Elasticsearch build. Nothing from this build is promoted.
  - \`ELASTICSEARCH_REF\` - \`$ELASTICSEARCH_REF\`
  - \`ELASTICSEARCH_GIT_COMMIT\` - [\`$ELASTICSEARCH_GIT_COMMIT\`](https://github.com/elastic/elasticsearch/commit/$ELASTICSEARCH_GIT_COMMIT)
  - Archive - \`$ES_ARCHIVE\`$VERSION_WARNING
EOF
