# Agent Builder Operations

| HTTP API (shorthand)    | `execute_api` tool invocation                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `POST /_query`          | `execute_api({"target":"elasticsearch","api":"esql.query","params":{"query":"<esql>"}})`                            |
| `POST /{index}/_search` | `execute_api({"target":"elasticsearch","api":"search","params":{"index":"<index>","query":<query>,"size":<size>}})` |

Replace `<query>` with the Query DSL object and `<size>` with the result limit from the skill's request. Supply any
requested sort, aggregations, or source filtering as additional flat schema parameters. The search registry explicitly
supports both GET and POST for this path. Invoke the built-in workflows with `platform.core.execute_workflow`, as
described in the skill.
