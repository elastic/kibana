#!/bin/bash

source .buildkite/scripts/common/util.sh

if [ "$KIBANA_MKI_QUALITY_GATE" == "1" ]; then
    echo "Triggered by Serverless Kibana Quality Gate"
    triggered_by="Serverless Quality Gate"
else
    echo "Triggered by Serverless Kibana Periodic Pipeline"
    triggered_by="Serverless Kibana Periodic Pipeline"
fi

KIBANA_BASE_IMAGE="docker.elastic.co/kibana-ci/kibana-serverless"
KIBANA_LATEST=${KIBANA_BASE_IMAGE}:latest

if [ -v KIBANA_MKI_IMAGE_COMMIT ]; then
    KBN_IMAGE=${KIBANA_BASE_IMAGE}:git-${KIBANA_MKI_IMAGE_COMMIT:0:12}
else
    KBN_IMAGE=${KIBANA_LATEST}
fi

docker_with_retry pull ${KBN_IMAGE}
build_date=$(docker inspect ${KBN_IMAGE} | jq -r '.[0].Config.Labels."org.label-schema.build-date"')
vcs_ref=$(docker inspect ${KBN_IMAGE} | jq -r '.[0].Config.Labels."org.label-schema.vcs-ref"')
vcs_url=$(docker inspect ${KBN_IMAGE} | jq -r '.[0].Config.Labels."org.label-schema.vcs-url"')
version=$(docker inspect ${KBN_IMAGE} | jq -r '.[0].Config.Labels."org.label-schema.version"')

# The Elasticsearch image is only overridden when one is requested, and never on a blocking quality gate run.
elasticsearch_image="none"
if [ -n "${ELASTICSEARCH_DOCKER_IMAGE:-}" ]; then
    if [ "$KIBANA_MKI_QUALITY_GATE" == "1" ] && [ "${KIBANA_MKI_QUALITY_GATE_MONITORING:-}" != "1" ]; then
        elasticsearch_image="$ELASTICSEARCH_DOCKER_IMAGE (ignored on a blocking quality gate run)"
    elif [[ "$KIBANA_MKI_QUALITY_GATE" == "1" &&
        "${KIBANA_MKI_QUALITY_GATE_MONITORING:-}" == "1" &&
        "${KIBANA_MKI_CUSTOM_ELASTICSEARCH_IMAGE:-}" == "1" ]]; then
        elasticsearch_image="$ELASTICSEARCH_DOCKER_IMAGE (custom image run, failed tests are not reported to GitHub)"
    else
        elasticsearch_image="$ELASTICSEARCH_DOCKER_IMAGE"
    fi
fi

markdown_text="""
#### $triggered_by

- Triggered from buildkite pipeline : $BUILDKITE_TRIGGERED_FROM_BUILD_PIPELINE_SLUG
- Triggered from build              : $BUILDKITE_TRIGGERED_FROM_BUILD_NUMBER

---

#### Kibana Container Metadata
- Build Date            : $build_date
- Github Commit Hash    : $vcs_ref
- Github Repo           : $vcs_url
- Version               : $version

---

#### Elasticsearch Image Override
- Requested Image       : $elasticsearch_image
"""
echo "${markdown_text//[*\\_]/\\&}" | buildkite-agent annotate --style "info"
