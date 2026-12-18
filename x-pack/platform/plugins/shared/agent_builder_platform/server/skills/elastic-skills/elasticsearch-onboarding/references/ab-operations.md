# Agent Builder Operations

| HTTP API (shorthand)                                | `execute_api` tool invocation                                                                                                                                                     |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /`                                             | `execute_api({"target":"elasticsearch","api":"info"})`                                                                                                                            |
| `GET /_cat/indices`                                 | `execute_api({"target":"elasticsearch","api":"cat.indices","params":{"index":"*","format":"json"}})`                                                                              |
| `GET /knowledge-base/_search`                       | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"knowledge-base","query":<query>}})`                                                                      |
| `GET /products/_search`                             | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"products","query":<query>}})`                                                                            |
| `GET /{index}/_count`                               | `execute_api({"target":"elasticsearch","api":"count","params":{"index":"<index>"}})`                                                                                              |
| `GET /{index}/_mapping`                             | `execute_api({"target":"elasticsearch","api":"indices.get_mapping","params":{"index":"<index>"}})`                                                                                |
| `POST /_aliases`                                    | `execute_api({"target":"elasticsearch","api":"indices.update_aliases","params":{"actions":<actions>}})`                                                                           |
| `POST /_bulk`                                       | `execute_api({"target":"elasticsearch","api":"bulk","params":{"index":"<index>","operations":<operations>}})`                                                                     |
| `POST /_query`                                      | `execute_api({"target":"elasticsearch","api":"esql.query","params":{"query":"<esql>"}})`                                                                                          |
| `POST /knowledge-base/_search`                      | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"knowledge-base","query":<query>}})`                                                                      |
| `POST /my-index/_rank_eval`                         | `execute_api({"target":"elasticsearch","api":"rank_eval","params":{"index":"my-index","requests":<requests>,"metric":<metric>}})`                                                 |
| `POST /my-index/_search`                            | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"my-index","retriever":<retriever>}})`                                                                    |
| `POST /products/_search`                            | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"products","query":<query>}})`                                                                            |
| `POST /{index}/_search`                             | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"<index>","query":<query>}})`                                                                             |
| `PUT /_ilm/policy/vector-rollover`                  | Gap: schemas 0.10.0 exposes policy only as a path string and omits its request body, so execute_api cannot supply the lifecycle policy object.                                    |
| `PUT /_inference/<task_type>/my-inference-endpoint` | `execute_api({"target":"elasticsearch","api":"inference.put","params":{"task_type":"<task_type>","inference_id":"my-inference-endpoint","inference_config":<inference-config>}})` |
| `PUT /_ingest/pipeline/embed-knowledge-base`        | `execute_api({"target":"elasticsearch","api":"ingest.put_pipeline","params":{"id":"embed-knowledge-base","processors":<processors>}})`                                            |
| `PUT /_ingest/pipeline/embedding-pipeline`          | `execute_api({"target":"elasticsearch","api":"ingest.put_pipeline","params":{"id":"embedding-pipeline","processors":<processors>}})`                                              |
| `PUT /_ingest/pipeline/{name}`                      | `execute_api({"target":"elasticsearch","api":"ingest.put_pipeline","params":{"id":"<name>","processors":<processors>}})`                                                          |
| `PUT /_query_rules/my-ruleset`                      | `execute_api({"target":"elasticsearch","api":"query-rules.put_ruleset","params":{"ruleset_id":"my-ruleset","rules":<rules>}})`                                                    |
| `PUT /_synonyms/my-synonyms`                        | `execute_api({"target":"elasticsearch","api":"synonyms.put_synonym","params":{"id":"my-synonyms","synonyms_set":<synonyms-set>}})`                                                |
| `PUT /_synonyms/product-synonyms`                   | `execute_api({"target":"elasticsearch","api":"synonyms.put_synonym","params":{"id":"product-synonyms","synonyms_set":<synonyms-set>}})`                                           |
| `PUT /_synonyms/{id}`                               | `execute_api({"target":"elasticsearch","api":"synonyms.put_synonym","params":{"id":"<id>","synonyms_set":<synonyms-set>}})`                                                       |
| `PUT /knowledge-base`                               | `execute_api({"target":"elasticsearch","api":"indices.create","params":{"index":"knowledge-base","mappings":<mappings>,"aliases":<aliases>}})`                                    |
| `PUT /my-index`                                     | `execute_api({"target":"elasticsearch","api":"indices.create","params":{"index":"my-index","mappings":<mappings>,"aliases":<aliases>}})`                                          |
| `PUT /products`                                     | `execute_api({"target":"elasticsearch","api":"indices.create","params":{"index":"products","mappings":<mappings>,"aliases":<aliases>}})`                                          |
| `PUT /products-v1`                                  | `execute_api({"target":"elasticsearch","api":"indices.create","params":{"index":"products-v1","mappings":<mappings>,"aliases":<aliases>}})`                                       |
| `PUT /{index}`                                      | `execute_api({"target":"elasticsearch","api":"indices.create","params":{"index":"<index>","mappings":<mappings>,"aliases":<aliases>}})`                                           |

## Notes

- Replace quoted placeholders with the index, pipeline name, synonym set ID, or ES|QL query from the task. The concrete
  index names match the examples in this skill.
- Replace unquoted placeholders with JSON values, not strings: `<query>` is a Query DSL object, `<mappings>` and
  `<aliases>` are objects, and `<actions>`, `<operations>`, `<processors>`, and `<synonyms-set>` are arrays.
- For search examples, copy every request body field into the flat `params` map alongside `index`. Use `knn` or
  `retriever` instead of `query` when the example uses those fields; preserve fields such as `size`, `_source`, `rank`,
  `aggs` (as `aggregations`), and `highlight` when present.
- For index creation, include the example's `settings` when present and use the approved mappings and aliases. For
  pipelines, preserve any additional body fields such as `description` and `on_failure`.
- For bulk ingestion, supply `operations` as an array of action metadata and document objects in their original order,
  converting each NDJSON line to an array entry. Set `index` to the approved default target.
- Keep the read/write approval protocol in the [cluster access reference](cluster-access/cluster-access.md). These
  mappings do not authorize writes.
