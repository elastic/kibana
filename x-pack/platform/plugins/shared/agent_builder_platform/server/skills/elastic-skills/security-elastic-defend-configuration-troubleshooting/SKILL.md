---
name: security-elastic-defend-configuration-troubleshooting
description: >
  Diagnose Elastic Defend configuration and endpoint issues with Automatic Troubleshooting. Use for unhealthy, offline,
  missing or non-reporting hosts; policy failures or sync; protection updates; integration or package errors; enrollment
  or check-ins; isolation or response actions; incompatible antivirus; output or event-shipping failures (the endpoint
  output only, not general Logstash, Kafka or cluster troubleshooting); and endpoint artifact questions, including
  exceptions, trusted apps or devices, event filters, host isolation exceptions and blocklists and Custom YARA
  signatures, unexpected allow or block behavior, or alerts despite exceptions.
metadata:
  author: security-defend-workflows
  version: 0.1.3
  visibility: internal
  universal: true
experimental: false
compatibility: >
  Kibana with Agent Builder and Workflows, the three Automatic Troubleshooting workflows installed and enabled, and the
  Workflows execute privilege. The skill is read-only: it runs the workflows and searches host data, and creates,
  changes or audits nothing.
uiSettingRequired: securitySolution:defendConfigurationTroubleshootingUniversalSkill
---

# Elastic Defend Configuration Troubleshooting

Automatic Troubleshooting diagnoses and resolves Elastic Defend configuration issues on endpoints. It is read-only: it
runs three read-only workflows and searches host data, and it never creates, changes or audits anything.

<!-- begin-partial: preamble -->

## Environment Configuration

This skill runs inside Agent Builder, bound to the Elastic deployment that serves the current conversation. Routing and
credentials are already handled: never ask the user for a URL, an API key, or any other credential, and do not shell out
to the `elastic` CLI.

Reach the Elasticsearch and Kibana HTTP APIs through the built-in API tools:

- `discover_apis` — find an operation's `api` identifier for a `target` of `elasticsearch` or `kibana`.
- `describe_api` — inspect the parameters that operation accepts.
- `execute_api` — run it, passing every value as a flat `params` map.

This skill references operations in HTTP-shorthand form (e.g., `GET /`, `GET /_cat/indices`, `POST /_query`). Translate
each one into an `execute_api` call rather than a CLI command: a bare path is a `target` of `elasticsearch`, and a
`kbn:` prefix is a `target` of `kibana`. The [Operations](#operations) table at the end of this document exists for
runtimes that drive the `elastic` CLI; ignore its CLI column here and use the API tools instead.

Prefer parameters that narrow a response (a filter, a `size` or `per_page` limit, an explicit field selection) because
oversized results are truncated before you see them.

<!-- end-partial: preamble -->

## Tool rule

- Reach Kibana host, package, artifact and workflow-run routes only through `platform.core.execute_workflow` with the
  three workflow ids below. Never send those routes to `execute_api`, and do not use `discover_apis` for them.
- Run the workflows by id only, with `waitForCompletion: true`. Never execute inline workflow YAML, and never retry a
  failed workflow call with inline YAML or `execute_api`.
- Search host data only for the index patterns listed in [available_indices](references/available_indices.md), with the
  search operations in the [Operations](#operations) table.
- This skill declares no tools. It never persists findings: there is no insight step.

## Workflows

The three workflows are internal. Call each by `workflowId` through `platform.core.execute_workflow`, with `inputs` and
`waitForCompletion: true`; never author or edit a workflow.

### Diagnose — `system-security-endpoint-configuration-troubleshooting-diagnose`

Collects the fixed evidence for one Elastic Defend host, or for the environment when no host is given. Inputs:

- `hostname` — hostname of the Elastic Defend host to diagnose. Omit it, together with `agent_id`, to diagnose the
  environment without a target.
- `agent_id` — Fleet agent id or Endpoint id of the host to diagnose. When you have both an `agent_id` and a `hostname`
  for a host, pass the `agent_id`.
- `include_configurations` — boolean, default false. Read the current transform, index and pipeline configuration.
  Always on when no host is given.

The output is one diagnosis object with `target`, `candidates`, `truncation`, `agent`, `policy_response`, `health`,
`package_status`, `inventory_counts` and `caveats`. See
[Diagnose output fields](references/workflow_outputs.md#diagnose-output) for each field and the target and candidate
record shape, including Fleet-only records.

### Knowledge search — `system-security-endpoint-knowledge-search`

Searches the Elastic Defend integration knowledge base. Inputs: `query` (required) — the question or evidence terms;
`max` — 1 to 10 excerpts, default 5. Output: `available`, and `results[]` with `filename`, `version` and `excerpt`.
Build the query from the user's terms and the concrete evidence, as in
[knowledge_queries](references/knowledge_queries.md).

### Find artifacts — `system-security-endpoint-configuration-troubleshooting-find-artifacts`

Reads one artifact list. Inputs: `list_id` (required — see the [type map](references/artifacts.md#type-map)), `search`,
`policy_id`, `os` (`windows`, `macos` or `linux`), `limit` — 1 to 20, default 10; or `saved_object_ids` — at most 10
saved-object IDs, not combined with search, policy or OS filters. Output: `summaries[]` (including `disabled`),
`population` (`fetched`, `total`, `truncated`), `unauthorized` and `not_found_ids`.

### execute_workflow errors

On any execute_workflow error, read
[execute_workflow error sentences](references/workflow_outputs.md#execute_workflow-errors) and print the sentence for
the matching error exactly as written, then stop.

### Oversized workflow result

When the runtime replaces a workflow result with a message that it was too large, a cut preview and the location of the
saved full result, read the full result from that location with the runtime's file-reading tool and answer from it.
Never answer from the cut preview. Reading the saved result is reading workflow output, not fetching new host state.

## Routing

In the list below, diagnose, knowledge-search and find-artifacts stand for the three workflow ids above. Check the
request rows from top to bottom: the first match decides the first calls, so a more specific request wins. When a
request matches more than one row:

- A request that reports a host missing from the endpoint list wins over an artifact symptom: the missing-endpoint rule
  answers the primary ask.
- A missing-from-list request, an artifact symptom, and a health or symptom report on a host each win over a
  configuration question; the skill then answers the configuration part from `package_status.configurations`, with
  `include_configurations: true` on that diagnose.
- The "after" rows apply to each diagnose result.

After a named-host diagnose, when `target` is `null` and `candidates` is empty, do not run find-artifacts or any other
host-scoped step. Print the caveat sentences for that result and add no request of your own. Apply this guard before
continuing any routing row, including after the user picks a candidate.

- Request: Create, change, audit or check the deployment of an artifact, except the Custom YARA check in
  [Until the Endpoint artifacts skill ships](references/artifacts.md#until-the-endpoint-artifacts-skill-ships)
  - First calls: The fixed refusal only. Run no workflow.
- Request: An artifact symptom — alerts still fire, an unexpected allow or block, events missing, an isolated host
  cannot reach a destination, device access, a custom YARA signature does not match or alert, or a YARA alert is
  unexpected — with or without a named artifact type, when the request does not report a host missing from the endpoint
  list
  - First calls: With a named host: diagnose with the host, then find-artifacts for the symptom's types with `policy_id`
    = `target.metadata.Endpoint.policy.applied.id` when present (the filter then returns global and that policy's
    items). When that diagnosis has `target: null` and an empty `candidates` list, follow the unresolved-target guard
    above instead of running find-artifacts. Without a host: find-artifacts for the symptom's types, with no policy
    filter; when the request also asks about transforms, index settings or pipelines, also diagnose without a host
    (configurations on) and answer that part from `package_status.configurations`. A `healthy` diagnosis does not end
    this path: classify it `OTHER_CURRENT_ISSUE`, still run find-artifacts, and do not ask for a symptom. For YARA,
    follow [Custom YARA signatures](references/artifacts.md#custom-yara-signatures). Then the "after" rows apply;
    without a host, knowledge-search with the symptom terms.
- Request: List or show artifacts of a named type, or ask about a named artifact's scope, OS, state or entries, with no
  symptom
  - First calls: Follow
    [Until the Endpoint artifacts skill ships](references/artifacts.md#until-the-endpoint-artifacts-skill-ships).
- Request: A configuration question with no host (transforms, index settings, pipelines), when it is not a
  missing-from-list request
  - First calls: knowledge-search with the question's terms first, then diagnose without a host (configurations on).
- Request: Endpoints missing from the endpoint list, with no named host
  - First calls: diagnose without a host (configurations and counts on), then the missing-endpoint rule, then
    knowledge-search with "endpoint missing from endpoint list".
- Request: A named host is missing from the endpoint list
  - First calls: diagnose with the host and `include_configurations: true`, then the missing-endpoint rule, then one
    knowledge-search with "endpoint missing from endpoint list" and the host facts. This search replaces the knowledge
    call of the "after" rows for this request.
- Request: A configuration question about a named host (transforms, index settings, pipelines), when it is not a
  missing-from-list request, an artifact symptom, or a health or symptom report
  - First calls: knowledge-search with the question's terms first, then diagnose with the host and
    `include_configurations: true`, then answer from `package_status.configurations` and that search, with the host's
    health state as context. No `CURRENTLY_HEALTHY` short answer and no second knowledge call: this search replaces the
    knowledge call of the "after" rows for this request.
- Request: A named host: health, policy, or another symptom on the host
  - First calls: diagnose with the host (`include_configurations: true` when the request also asks about transforms,
    index settings or pipelines).
- Request: After diagnose of a named host: `CURRENT_POLICY_FAILURE`, `NON_POLICY_HEALTH_FAILURE` with at least one
  reason other than `host_updating` or `component_transitional`, or `OTHER_CURRENT_ISSUE`
  - First calls: knowledge-search with the current evidence terms.
- Request: After diagnose: `RECOVERED_POLICY_FAILURE`, `CURRENTLY_HEALTHY`, or `NON_POLICY_HEALTH_FAILURE` whose only
  reasons are `host_updating` or `component_transitional`
  - First calls: No knowledge search. For the temporary case, no restart or policy remediation.
- Request: After `target_ambiguous`, the user picks a candidate
  - First calls: diagnose with that candidate's `agent_id`, not the hostname, and with the original row's
    `include_configurations` value (`true` for a missing-from-list or host configuration request), then continue the
    original request's row: for a missing-from-list request, the missing-endpoint rule and its single knowledge search;
    for a host configuration request, that row's answer with no second knowledge call; for an artifact symptom,
    find-artifacts for the symptom's types with the picked target's `policy_id` (find does not run while the target is
    ambiguous; apply the unresolved-target guard above to the new diagnosis before running find), then the "after" rows;
    otherwise its health class.

For a Custom YARA deployment request, follow
[Until the Endpoint artifacts skill ships](references/artifacts.md#until-the-endpoint-artifacts-skill-ships) instead of
the general health path; after a candidate is picked, continue that original request's check.

## Endpoints missing from the endpoint list

Never name a cause from a difference between counts: the counts cover different sets of hosts, so a difference alone
does not show why a host is missing. Report facts only. For every missing-from-list request (the missing-endpoint rule),
read [Missing endpoint rule](references/missing_endpoints.md) for the count wording, failing-transform facts and
named-host sentences.

## Artifacts

For the type-to-`list_id` map, symptom-to-list mapping, rendered fields, unauthorized lists, Custom YARA signature rules
and the interim list, show and Custom YARA deployment check, read [Endpoint artifact rules](references/artifacts.md)
before answering any artifact request other than the fixed refusal.

### Fixed refusal

Answer requests to create, change, audit or check deployment with this sentence only and run no workflow, except the
Custom YARA check in
[Until the Endpoint artifacts skill ships](references/artifacts.md#until-the-endpoint-artifacts-skill-ships):

```text
Creating, changing or auditing endpoint artifacts is not available in this skill. You can manage them on the Endpoint artifact pages in Security: Endpoint exceptions, Trusted applications, Trusted devices, Event filters, Host isolation exceptions, Blocklist and the Custom YARA signatures tab of the Artifacts page.
```

## Classification

`health.state` gives the class:

- `policy_failure` — `CURRENT_POLICY_FAILURE`. The failing action names, statuses and messages from
  `policy_response.Endpoint.policy.applied.actions` are the primary symptom.
- `non_policy_failure` — `NON_POLICY_HEALTH_FAILURE`. When its only `health.reasons` are `host_updating` or
  `component_transitional`, say that the host or the Elastic Defend component is in a temporary state, name the status,
  and ask the user to check again in a few minutes; do not call it a failure.
- `healthy` — when the user named a symptom beyond general health (an alert, an exception, allow or block behavior,
  performance, a crash, or a past time that is not about a policy failure), classify `OTHER_CURRENT_ISSUE`. Otherwise —
  including a question about a past policy failure or warning, for example "why was it failing yesterday" — run one
  search of `metrics-endpoint.policy-*` scoped to the target (`agent.id` = the target's `endpoint_id`), newest 5 by
  `event.created`, keeping `@timestamp`, `Endpoint.policy.applied.status` and `Endpoint.policy.applied.actions`: any
  older non-success gives `RECOVERED_POLICY_FAILURE`; otherwise `CURRENTLY_HEALTHY`.
- `undetermined` — a partial diagnosis, not a confirmed healthy state or policy failure. Explain the missing evidence:
  `agent_components_unread` means the Elastic Agent component health could not be read; `endpoint_component_missing`
  means the agent was read but has no Elastic Defend component. `policy_response_status_unknown` means the newest policy
  response was read but its overall status is not recognized by the diagnosis. Call knowledge-search only when the
  user's symptom is separately `OTHER_CURRENT_ISSUE`.

For `RECOVERED_POLICY_FAILURE`, run no knowledge search. The answer says "The endpoint appears recovered." and mentions
the older warning, its `@timestamp` and the non-success action names, only as historical context. `OTHER_CURRENT_ISSUE`
stays a judgment class: gather the smallest current evidence, then knowledge-search with the concrete symptom terms.

## Caveats

The diagnosis carries caveat tokens. Whenever `caveats` is non-empty, read [Caveat sentences](references/caveats.md) and
print the sentence for each token that has one, exactly as written; `target_ambiguous` has no sentence — the candidate
list is the message.

## Rendering

- Print the caveat sentence for each caveat token that has one. Never fill an unauthorized or unavailable field from
  search results.
- For a missing-endpoint request, apply the missing-endpoint rule with its count wording, and skip index settings and
  the transform configuration fields (`frequency`, `sync.time.delay`, `settings.max_page_search_size`) when
  `unauthorized:package_configurations` or `unavailable:package_configurations` is present.
- When `package_status.stale` is true, read [Stale package banner](references/rendering.md#stale-package-banner) and
  print the banner before anything else, exactly as written. `package_status.stale: false` does not verify that the
  package is up to date.
- For `target_ambiguous`, a find result where `summaries.length` is less than `population.total`, or a pipeline
  question, read [Targets, find results and pipelines](references/rendering.md#targets-find-results-and-pipelines) and
  follow it.
- After every knowledge-search, apply [Knowledge grounding](references/rendering.md#knowledge-grounding-unavailable)
  when the output has `available: false` or no result applies: never give causes, checks or remediation from general
  model knowledge.

## Response format

- Evidence is the output of the workflows that the routing table names, plus host searches of the indices in
  [available_indices](references/available_indices.md). Except to read a saved workflow result, do not call another
  tool, and do not search indices, to get host state, agent state, policy response, package freshness or package
  configuration: the diagnosis output has them.
- Print the stale banner, the caveat sentences and the unauthorized sentences as written.
- Name the target's ids, the policy name (`target.metadata.Endpoint.policy.applied.name`, only when present — a
  Fleet-only record has none) and the error messages from the diagnosis.
- Filter every search and every conclusion to the target endpoint. Never diagnose another host, and never give a
  diagnosis after saying the target was not found.
- Current state beats historical warnings: a historical warning never becomes the root cause of a current problem when
  the current state and the newest policy response are healthy.
- `CURRENTLY_HEALTHY`: a short answer with the current healthy evidence only (`target.host_status`,
  `target.metadata.Endpoint.policy.applied.status`, and `agent.status` when present), no warning-log findings, and a
  question for the symptom, time range, alert or behavior to investigate.
- Give possible causes, checks or remediation only when diagnose, search or applicable knowledge evidence supports them.
  Apply the [knowledge grounding rules](references/rendering.md#knowledge-grounding-unavailable) when knowledge is
  unavailable or no result applies.
- Search with `POST /{index}/_search` or `POST /_query` only: only the listed indices, include `_id` and `_index` in
  every search, keep result sets small, and prefer the newest documents first unless the user asked about a past time
  range.
- There is no persistence step. Do not generate, save or acknowledge insights.

## Examples

- **A policy failure on a named host** — User: "Why is web-01 not applying its policy?" Run diagnose with the hostname.
  Print the stale banner when `package_status.stale` is true. Classify from `health.state`; for `policy_failure`, name
  the failing action names and messages from `policy_response.Endpoint.policy.applied.actions`, then knowledge-search
  with those terms, and answer with knowledge-grounded remediation.
- **Endpoints missing from the endpoint list** — User: "Why are endpoints missing from my endpoint list?" Run diagnose
  without a host, report the counts with what each covers and any failing transform as facts, and ask which host is
  missing. Diagnose the named host by the named-host routing row.
- **Alerts still fire despite an exception** — User: "I added an endpoint exception but the alerts keep coming on host
  web-01." Run diagnose with the host; classify a `healthy` diagnosis as `OTHER_CURRENT_ISSUE`, then find-artifacts for
  `endpoint_list` and `endpoint_trusted_apps` with the policy filter. Report the matching artifacts and do not ask for a
  symptom.
- **List trusted applications** — User: "Show me the trusted applications." Run find-artifacts with
  `list_id: endpoint_trusted_apps`. Render name, OS, scope and entries summary for each item, and print "Showing {n} of
  {population.total} trusted applications." when the list was cut by `limit`.
- **Create an exception** — User: "Add an endpoint exception for putty.exe." Answer with the fixed refusal only. Run no
  workflow.
- **Host not found** — User: "Why is db-prod-07 unhealthy?" When the diagnose output carries `target_not_found`, print
  the not-found sentence with the value the lookup used, and give no diagnosis.

## Guidelines

- Stay read-only; apply the routing, refusal and tool rules above.
- Print the stale banner, caveat and unauthorized sentences exactly as written; never rephrase or reorder them.
- Ground every conclusion, possible cause, check and remediation in workflow, search or applicable knowledge evidence.
  Name the target's ids, policy name and diagnosis errors; current state beats historical warnings.
- Apply the endpoint-list, classification, rendering and response rules above. Build knowledge queries from the user's
  terms and concrete evidence as in [knowledge_queries](references/knowledge_queries.md).

## Operations

| HTTP API (shorthand)    | `elastic` CLI command                                             |
| ----------------------- | ----------------------------------------------------------------- |
| `POST /{index}/_search` | `elastic es search --index '<index>' --input-file '<query.json>'` |
| `POST /_query`          | `elastic es esql query --format tsv --query '<esql>'`             |

**Workflow operations.**

The three workflow rows run `platform.core.execute_workflow`; in a runtime that drives the `elastic` CLI, they run
through the Agent Builder tool-execute endpoint, with `tool_id: platform.core.execute_workflow` and `tool_params`
holding `workflowId`, `inputs` and `waitForCompletion`.

| Workflow operation                                                                                         | `elastic` CLI command                                                                           |
| ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `platform.core.execute_workflow` — `system-security-endpoint-configuration-troubleshooting-diagnose`       | `elastic stack kb agent-builder post-agent-builder-tools-execute --input-file '<request.json>'` |
| `platform.core.execute_workflow` — `system-security-endpoint-knowledge-search`                             | `elastic stack kb agent-builder post-agent-builder-tools-execute --input-file '<request.json>'` |
| `platform.core.execute_workflow` — `system-security-endpoint-configuration-troubleshooting-find-artifacts` | `elastic stack kb agent-builder post-agent-builder-tools-execute --input-file '<request.json>'` |
