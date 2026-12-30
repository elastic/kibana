# Agent Builder Operations

| HTTP API (shorthand)                               | `execute_api` tool invocation                                                                                                                                                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `DELETE kbn:/api/observability/slos/{id}`          | `execute_api({"target":"kibana","api":"slo.delete-slo","params":{"id":"<id>"}})`                                                                                                                                                     |
| `GET /<index>/_mapping`                            | `execute_api({"target":"elasticsearch","api":"indices.get_mapping","params":{"index":"<index>"}})`                                                                                                                                   |
| `GET /_field_caps`                                 | `execute_api({"target":"elasticsearch","api":"field_caps","params":{"index":"<index>","fields":<fields>}})`                                                                                                                          |
| `GET /_ml/anomaly_detectors`                       | `execute_api({"target":"elasticsearch","api":"ml.get_jobs","params":{"job_id":"_all"}})`                                                                                                                                             |
| `GET /_resolve/index/<pattern>`                    | `execute_api({"target":"elasticsearch","api":"indices.resolve_index","params":{"name":"<pattern>"}})`                                                                                                                                |
| `GET /_resolve/index/metrics-apm*`                 | `execute_api({"target":"elasticsearch","api":"indices.resolve_index","params":{"name":"metrics-apm*"}})`                                                                                                                             |
| `GET kbn:/api/alerting/rules/_find`                | `execute_api({"target":"kibana","api":"alerting.get-alerting-rules-find","params":{"filter":"<filter>"}})`                                                                                                                           |
| `GET kbn:/api/observability/slos`                  | `execute_api({"target":"kibana","api":"slo.find-slos","params":{"kqlQuery":"<kql>"}})`                                                                                                                                               |
| `GET kbn:/api/observability/slos/_definitions`     | `execute_api({"target":"kibana","api":"slo.get-definitions"})`                                                                                                                                                                       |
| `GET kbn:/api/observability/slos/{id}`             | `execute_api({"target":"kibana","api":"slo.get-slo","params":{"id":"<id>"}})`                                                                                                                                                        |
| `GET kbn:/api/synthetics/monitors`                 | `execute_api({"target":"kibana","api":"synthetics.get-synthetic-monitors"})`                                                                                                                                                         |
| `POST /_query`                                     | `execute_api({"target":"elasticsearch","api":"esql.query","params":{"query":"<esql>"}})`                                                                                                                                             |
| `POST kbn:/api/alerting/rule/{id}`                 | `execute_api({"target":"kibana","api":"alerting.post-alerting-rule-id","params":{"id":"<id>","name":"<name>","consumer":"<consumer>","rule_type_id":"<rule-type-id>","schedule":<schedule>,"params":<params>,"actions":<actions>}})` |
| `POST kbn:/api/alerting/rule/{id}/_disable`        | `execute_api({"target":"kibana","api":"alerting.post-alerting-rule-id-disable","params":{"id":"<id>"}})`                                                                                                                             |
| `POST kbn:/api/alerting/rule/{id}/snooze_schedule` | `execute_api({"target":"kibana","api":"alerting.post-alerting-rule-id-snooze-schedule","params":{"id":"<id>","schedule":<schedule>}})`                                                                                               |
| `POST kbn:/api/maintenance_window`                 | `execute_api({"target":"kibana","api":"maintenance-window.post-maintenance-window","params":{"body":<body>}})`                                                                                                                       |
| `POST kbn:/api/observability/slos`                 | Gap: the agent does not create SLOs in Agent Builder. Propose the SLO as an `observability.slo_definition` attachment and let the user create it from the card, as described in Saving an SLO.                                       |
| `POST kbn:/api/observability/slos/{id}/_reset`     | `execute_api({"target":"kibana","api":"slo.reset-slo","params":{"id":"<id>"}})`                                                                                                                                                      |
| `POST kbn:/api/observability/slos/{id}/disable`    | `execute_api({"target":"kibana","api":"slo.disable-slo","params":{"id":"<id>"}})`                                                                                                                                                    |
| `POST kbn:/api/observability/slos/{id}/enable`     | `execute_api({"target":"kibana","api":"slo.enable-slo","params":{"id":"<id>"}})`                                                                                                                                                     |
| `POST kbn:/api/synthetics/monitors`                | `execute_api({"target":"kibana","api":"synthetics.post-synthetic-monitors","params":{"body":<body>}})`                                                                                                                               |
| `PUT kbn:/api/observability/slos/{id}`             | Gap: the agent does not update SLOs in Agent Builder. Propose the change as an `observability.slo_definition` attachment and let the user apply it from the card, as described in Saving an SLO.                                     |

## Notes

- Replace quoted placeholders with the string the step gives: an index or index pattern, an SLO or rule id, an ES|QL
  query, or a KQL filter. `<kql>` is a KQL query string over SLO fields, which is that API's own contract.
- Replace unquoted placeholders with JSON values, not strings: `<fields>` is an array of field names or patterns,
  `<schedule>`, `<params>` and `<body>` are objects, and `<actions>` is an array.
- Leave out any parameter the step gives no value for. Add `per_page` and `page` beside `filter` to page rule results,
  and `includeOutdatedOnly` to list only outdated SLO definitions.
- For `GET /_field_caps`, set `index` to the index pattern the indicator reads from.
- For `POST /_query`, add the step's other request fields, such as `filter` or `params`, beside `query`.
- For the burn-rate rule, `rule_type_id` is `slo.rules.burnRate`. Take `consumer`, `schedule`, `params` and `actions`
  from [burn-rate-rules.md](burn-rate-rules.md).
- For the snooze schedule and the maintenance window, build `<schedule>` and `<body>` from the request body the step
  describes.

## Saving an SLO

The two `Gap:` rows for SLO create and update do not mean the task needs another runtime. In Agent Builder the user
creates or updates the SLO from a card in the conversation, after reviewing the definition and a preview of the
indicator. Never call the create or update API, through `execute_api` or any other tool.

1. Finish the design steps of the skill first: confirm the fields, measure the baseline, and choose the target, the time
   window, and the budgeting method.
2. For a new SLO, call the `attachments.add` tool with `type` set to `observability.slo_definition` and `data` set to
   `{"definition": <body>}`, where `<body>` is the full request body described in
   [slo-api-schemas.md](slo-api-schemas.md).
3. For a change to an existing SLO, read it with `GET kbn:/api/observability/slos/{id}`, copy its definition fields, and
   apply the change. Then call `attachments.add` with `data` set to `{"sloId": "<id>", "definition": <body>}`. `<body>`
   is the full definition, not only the changed fields. Tell the user that updating resets the transform and recomputes
   history.
4. To revise a proposal, call the `attachments.update` tool with the same `attachment_id` and the full `data`.
5. Put `<render_attachment id="<attachment_id>" version="<version>" />` in the reply, with the values the tool returned.
   The `version` attribute is always required.
6. Tell the user to review the card and select **Create SLO** or **Update SLO**. The SLO exists, or changes, only after
   the user saves it from the card. Never report it as created or updated before that.
7. When the tool returns a validation error, correct the definition and call it again.
8. After the user confirms the save, read the SLO back with `GET kbn:/api/observability/slos/{id}` and confirm it is
   computing before reporting success.
