#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

export CI_STATS_DISABLED=true

shared=x-pack/platform/plugins/shared
observability=x-pack/solutions/observability/plugins
nightshift=$observability/nightshift/scripts
security=x-pack/solutions/security/plugins/security_solution/scripts
elasticsearch=(curl --fail-with-body -sS -u elastic:changeme -w '\n')
kibana=("${elasticsearch[@]}" -H 'kbn-xsrf: true' -H 'x-elastic-internal-origin: Kibana')
failed=()

seed() {
  local name=$1
  shift
  echo "=== Seeding $name ==="
  if ! timeout --kill-after=10s 5m "$@"; then
    echo "Failed to seed $name" >&2
    failed+=("$name")
  fi
}

for flag in nightshift.enabled notificationCenter.uiEnabled; do
  seed "$flag" "${kibana[@]}" -X PUT "http://localhost:5601/internal/feature-flags/overrides/$flag" \
    -H 'Content-Type: application/json' -d '{"value":true}'
done

for dataset in logs ecommerce flights logstsdb; do
  seed "$dataset" "${kibana[@]}" -X POST "http://localhost:5601/api/sample_data/$dataset"
done

seed makelogs node scripts/makelogs --auth elastic:changeme --count 2000 --no-reset
seed synthtrace node scripts/synthtrace logs_traces_hosts --from=now-1h --to=now
seed data-forge node x-pack/scripts/data_forge.js --config /dev/stdin <<'YAML'
kibana:
  installAssets: true
indexing:
  dataset: fake_hosts
  eventsPerCycle: 5
  interval: 60000
schedule:
  - template: good
    start: now-1h
    end: now
YAML
seed observability-rules node scripts/create_observability_rules.js
seed synthetics env SPACE_ID=default RESOURCE_PREFIX=river node x-pack/scripts/synthetics_forge.js create
seed synthetic-checks node scripts/synthtrace synthetics_overview --from=now-1h --to=now
seed nightshift-setup node "$observability/nightshift_investigations/scripts/setup_local_dev.js" --space-only
seed significant-events node scripts/seed_sigevents_env.js
seed nightshift-investigations node -r @kbn/setup-node-env "$nightshift/seed_nightshift_investigations.ts"
seed nightshift-automations node -r @kbn/setup-node-env "$nightshift/seed_nightshift_automations.ts" --standalone
seed nightshift-onboarding node -r @kbn/setup-node-env "$nightshift/seed_nightshift_onboarding.ts"

seed security node "$security/data/generate_cli.js" -n 100 -h 5 -u 5 \
  --start-date 1d --end-date now --packs okta,aws-iam --attacks
seed endpoint node "$security/endpoint/resolver_generator.js"
seed osquery node "$shared/osquery/scripts/create_actions" --count 25 --scheduledExecutions 5
seed cases node "$shared/cases/scripts/generate_cases.js" --comments 2
seed notifications node "$shared/notification_center/scripts/seed_notifications.js" \
  --kibana-url http://localhost:5601 --es-url http://localhost:9200

seed context-engine "${kibana[@]}" -X POST http://localhost:5601/internal/kibana/settings \
  -H 'Content-Type: application/json' -d '{"changes":{"contextEngine:enabled":true}}' -o /dev/null

ai_index_id=river-sample-ki
sample_template=$("${elasticsearch[@]}" --max-time 30 http://localhost:9200/_component_template/ai-index@mappings |
  jq -e --arg index "ai-index-idx-$ai_index_id" '{
    index_patterns: [$index],
    priority: 501,
    template: (.component_templates[0].component_template.template | del(.mappings.properties[].fields.semantic))
  }')
seed knowledge-template "${elasticsearch[@]}" -X PUT \
  "http://localhost:9200/_index_template/$ai_index_id" -H 'Content-Type: application/json' \
  --data-binary "$sample_template"
seed knowledge-items node scripts/seed_ki_sample_data.js --ai-index-id "$ai_index_id"

if (( ${#failed[@]} )); then
  echo "Failed to seed demo data for: ${failed[*]}" >&2
  exit 1
fi
