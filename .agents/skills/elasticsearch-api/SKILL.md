---
name: elasticsearch-api
description: >-
  Find the Elasticsearch cluster a local Kibana is connected to, including a
  remote host in config/kibana.dev.yml, and inspect that live cluster as the
  superuser. Use before writing queries, mappings, index patterns, or rules
  into code. Prefer what this cluster returns over queries, mappings, and
  examples found elsewhere in the repo.
---

# Live Elasticsearch

Queries, mappings, and index names elsewhere in this repo describe some cluster at some point. They are candidates. The cluster Kibana is connected to right now is the source of truth for which indices, fields, types, and values exist.

Kibana APIs (saved objects, spaces, importing a rule, compiling KQL) go through the `kibana-api` skill. This skill talks to Elasticsearch only.

## Connect

The helper is bash. Source it from bash even if the parent shell is zsh. Batch every call for one task in a single `bash` process so detection runs once.

```bash
bash <<'EOF'
set -euo pipefail
source "$(git rev-parse --show-toplevel)/scripts/elasticsearch_api_common.sh"
es_curl "$ES_URL/"
EOF
```

`set -e` stops the script when detection fails. Success may print `Detected Elasticsearch at ...` to stderr. That line is not a failure. Stop only when `source` exits non-zero, then ask for `ES_URL` and `ES_AUTH`. Do not guess another host.

After sourcing:

- **`ES_URL`** — cluster URL. This is the host Kibana uses, often a remote cluster.
- **`ES_AUTH`** — `user:password` for the superuser. Do not print it.
- **`es_curl [curl args...]`** — curl with that user, `Content-Type: application/json`, and `-k` on https

Resolution order:

1. `ES_URL` and `ES_AUTH` if they are already set and accepted
2. The first uncommented `elasticsearch.hosts` entry in `config/kibana.dev.yml`, then `config/kibana.yml`. A host in the dev file is the cluster Kibana is using, and it wins over localhost.
3. `http://localhost:9200`, then `https://localhost:9200`

Auth candidates, in order: `elastic:changeme`, then `elastic_serverless:changeme`. Stateful `pnpm es snapshot` uses `elastic`. Serverless uses `elastic_serverless`. Both passwords default to `changeme`.

The helper only parses a literal `http://` or `https://` URL as the first host: an inline array, a bare URL, or a YAML list. It skips comments. It does not expand environment variables, and it does not read `elasticsearch.cloud.id`.

After sourcing, read `config/kibana.dev.yml`. If that file sets `elasticsearch.hosts` or `elasticsearch.cloud.id` and `ES_URL` is not that cluster, stop and ask for `ES_URL`. A localhost result in that case is the wrong cluster. Do not query it.

`elasticsearch.password` in that file belongs to `elasticsearch.username`, usually `kibana_system`. Do not use it. If the superuser password is not one of the candidates above, ask for `ES_AUTH` and set it before sourcing.

## Who you authenticate as

You authenticate as the superuser used on the Kibana login form. That is `elastic` on a stateful cluster and `elastic_serverless` on serverless.

Kibana's own `elasticsearch.username` is `kibana_system`. That account maintains Kibana's system indices. Leave it alone.

This client sees the cluster as that superuser. A limited login, document-level security, or a data view filter can hide documents that this client returns. Kibana's server base path (for example `/ftw`) is not part of the Elasticsearch URL.

## Read-only

Exploration uses GET, plus POST to `_search`, `_query`, `_eql/search`, `_field_caps`, `_count`, and `_validate/query`.

Do not index documents, delete data, change index settings, or change security unless the user explicitly asks for that write.

## Trust this cluster

Run this sequence before writing a query, mapping, index pattern, or rule into code. A field, value, or index name that appears only in repo code does not exist until this cluster returns it. Summarize what you found. Add `filter_path` when a response would otherwise be large. Do not paste large `_source` payloads into the chat.

1. **Confirm the cluster.** `es_curl "$ES_URL/"` and read `cluster_name` and `version.number`. When the dev file names a remote host, this response must be that cluster.
2. **Resolve the target on this cluster.** Find the data stream or index pattern the artifact will store. Read `timestamp_field` from the data stream. Ignore system indices (`.kibana*`, `.internal*`, `.security*`) unless the task is about them. A backing index such as `.ds-logs-foo-000001` is the wrong string to save.
3. **Inventory the fields on this cluster.** `_field_caps` with an explicit `fields` list, or `GET /<target>/_mapping/field/<field>` for one field. A `text` field is searched as text. Terms filters and aggregations need the `keyword` field. Check `searchable` and `aggregatable`.
4. **Sample a few documents.** `size` 5 to 20, sort by the time field descending, a time range, and an `_source` list of the fields you will use.
5. **Check the values you will filter on.** A `terms` aggregation or an ES|QL `STATS ... BY` on those fields. Use a value this cluster returned.
6. **Run the query you intend to save.** ES|QL goes to `_query`, Query DSL to `_search`, EQL to `_eql/search`. Copy it into code only when the response is the set of hits you expected.

For a template a config will reference: `GET /_index_template/<name>` and `GET /_component_template/<name>`.

KQL is not executed by Elasticsearch. Confirm the field names and values here. To compile a KQL string, use the `kibana-api` skill.

## What gets saved

The string saved in code is the query this cluster already ran.

- The index pattern or data stream name, not a backing index.
- Field names this cluster returned, using the `keyword` field for terms filters and aggregations.
- Values that appeared in the sample or the aggregation.
- The data stream's `timestamp_field` (usually `@timestamp`) in the time range.
- An ES|QL rule stores the same string you posted to `_query`. A Query DSL rule stores the same object you posted to `_search`.
