/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * Curated from elastic/agent-skills-sandbox skills/kibana/tines-to-workflows/references @ 76ea8fa
 * for batch translation by the generate-workflow graph: Tines knowledge kept verbatim, instructions
 * the generator already covers or that need a user removed. Kibana owns this copy: edit it here.
 */

export const TINES_JSON_SCHEMA = `# Tines Story Export Schema

Tines publishes an export format but no stable public JSON Schema. Parse conservatively, preserve unknown fields, and
surface version drift. The export field is \`agents[]\`; call each entry an **Action** in user-facing text.

## Contents

- Root Fields
- Action Fields
- Type Aliases
- Links
- Graph Analysis
- Triggers
- Marketplace Integrations
- Expressions and References
- Transform Modes
- Schema Drift

## Root Fields

| Field                    | Expected shape | Use                                                          |
| ------------------------ | -------------- | ------------------------------------------------------------ |
| \`schema_version\`         | integer        | Detect format generation; observed versions include 3 and 30 |
| \`standard_lib_version\`   | integer        | Record formula-library context                               |
| \`action_runtime_version\` | integer        | Record Action runtime context                                |
| \`name\`                   | string         | Workflow name                                                |
| \`description\`            | string or null | Workflow description                                         |
| \`guid\`                   | string         | Stable story identity                                        |
| \`slug\`                   | string         | Story slug                                                   |
| \`agents\`                 | array          | Action definitions                                           |
| \`links\`                  | array          | Directed edges between Actions                               |
| \`integrations\`           | array          | Marketplace action inputs bound by \`action_guid\`             |
| \`entry_agent_guid\`       | string or null | Optional explicit entry Action                               |
| \`exit_agent_guids\`       | array          | Optional exit Actions                                        |
| \`send_to_stories\`        | array          | Sub-story metadata                                           |
| \`exported_at\`            | string         | Export timestamp                                             |

Require the root to be an object and \`agents\` and \`links\` to be arrays. Require every Action to have a non-empty \`name\`
and \`type\`. Preserve but do not rely on diagram layout or coordinates.

## Action Fields

Common Action fields:

\`\`\`json
{
  "guid": "action-guid",
  "name": "Lookup User",
  "type": "Agents::HTTPRequestAgent",
  "disabled": false,
  "description": null,
  "options": {},
  "schedule": null
}
\`\`\`

Treat a missing \`disabled\` as \`false\`. Treat a missing \`options\` as an empty object only for inventory; a mapper may
still require type-specific options.

## Type Aliases

Normalize legacy class names and newer shorthand before mapping:

| Export values                                                                | Normalized type   |
| ---------------------------------------------------------------------------- | ----------------- |
| \`Agents::WebhookAgent\`, \`webhook\`, \`webhookAgent\`                            | \`webhook\`         |
| \`Agents::HTTPRequestAgent\`, \`httpRequest\`, \`http_request\`                    | \`http_request\`    |
| \`Agents::TriggerAgent\`, \`trigger\`, \`condition\`                               | \`condition\`       |
| \`Agents::EventTransformationAgent\`, \`eventTransformation\`, \`event_transform\` | \`event_transform\` |
| \`Agents::EmailAgent\`, \`email\`, \`sendEmail\`                                   | \`send_email\`      |
| \`Agents::IMAPAgent\`, \`imap\`, \`receiveEmail\`                                  | \`receive_email\`   |
| \`Agents::SendToStoryAgent\`, \`sendToStory\`                                    | \`send_to_story\`   |
| \`Agents::LLMAgent\`, \`llm\`, \`aiAgent\`                                         | \`ai_agent\`        |
| \`Agents::GroupAgent\`, \`group\`                                                | \`group\`           |
| \`Agents::RunScriptAgent\`, \`runScript\`                                        | \`run_script\`      |

\`Agents::TriggerAgent\` is a **Condition Action**, not a story trigger.

## Links

Two observed link shapes identify Actions by array index:

\`\`\`json
{ "source": 0, "receiver": 1, "type": "DEFAULT" }
\`\`\`

\`\`\`json
{ "sourceIdentifier": 0, "receiverIdentifier": 1, "type": "NO_MATCH" }
\`\`\`

Live marketplace exports may omit \`type\` and instead use \`link_type\`:

\`\`\`json
{ "source": 1, "receiver": 2, "link_type": "secondary" }
\`\`\`

Accept the corresponding snake_case identifier keys as aliases. Prefer \`type\` when present; otherwise read \`link_type\`.
Reject:

- Non-integer endpoints.
- Negative endpoints.
- Endpoints greater than or equal to \`agents.length\`.
- Self-links unless cycle analysis handles and reports them explicitly.

Normalize link types:

| Link type              | Meaning                                           |
| ---------------------- | ------------------------------------------------- |
| \`DEFAULT\` or missing   | Ordinary success path                             |
| \`NO_MATCH\`             | Condition false path; candidate for \`else\`        |
| \`link_type: secondary\` | Same as \`NO_MATCH\` in live marketplace exports    |
| \`FAILURE\`              | Failure path; candidate for \`on-failure.fallback\` |

Links point to array positions, not Action GUIDs. Reordering \`agents[]\` without rewriting links changes the story.

## Graph Analysis

Build the graph over enabled Actions:

1. Validate all raw link endpoints before filtering disabled Actions.
2. Calculate adjacency, reverse adjacency, indegree, and outdegree.
3. Sources are enabled Actions with indegree zero plus explicitly scheduled Actions.
4. Record every node with indegree greater than one as a join.
5. Compute a deterministic topological order using Action index to break ties.
6. Detect strongly connected components before treating a failed topological sort as an error.
7. Classify a cycle as a polling candidate only under the contract in \`graph-conversion-rules.md\`.

Do not mistake visual board order for dependency order.

## Triggers

- An Action with a non-empty \`schedule\` is a scheduled entry point.
- Analyze a Webhook's name, description, path, sample payload fields, direct descendants, and downstream references.
- Resolve a unique high-confidence match directly. A Webhook clearly carrying Security alert ids, alerts, and rule
  metadata should use the available alert trigger and \`event.*\`.
- Use \`manual\` as the fallback for an arbitrary external webhook body, not as the automatic Webhook mapping.
- A non-Webhook source may represent an incomplete export, sub-story input, or manual input.
- Multiple sources can become multiple triggers only if their runtime data contracts are compatible.

## Marketplace Integrations

Root \`integrations[]\` entries bind to an HTTP Action with \`action_guid\`. Each entry has \`action_inputs[]\` whose \`value\`
fields are the user-authored configuration. \`type: CREDENTIAL\` inputs are connector requirements even when the Action
options reference them as \`<<INPUT.slack_credential>>\` rather than \`<<CREDENTIAL.*>>\`.

Marketplace templates often set \`options.payload\` to \`=LOCAL.final_payload\` or \`=LOCAL.final\` and put \`REJECT\` /
\`LAMBDA\` scaffolding under \`options.local\`. Treat that \`options.local\` block as scaffolding only when all of these hold:

- The Action \`guid\` matches an \`integrations[].action_guid\`.
- \`options.payload\` is \`=LOCAL.final_payload\` or \`=LOCAL.final\`.
- That integration has \`action_inputs\`.

That scaffolding is not user-authored logic. Scan formulas, dialects, and credential references in:

- Action \`options\`, excluding \`options.local\` only when those three conditions hold
- \`integrations[].action_inputs[].value\`

Otherwise scan \`options.local\` with the rest of the Action options. A hand-authored payload such as \`=LOCAL.result\`
keeps formulas, credentials, and resources nested under \`local\`.

Do not scan descriptions, \`llm_json_schema\`, diagram layout, or other prose. Match a function call only inside an \`=\`
formula or a \`<<...>>\` region, and skip quoted literals. Help text such as \`Check ID (C123)\` is not a formula even when
it sits in an Action option. Decode a JSON-encoded integration \`value\` once before that match so \`\\u003c\\u003c\` becomes
\`<<\`.

## Expressions and References

Inspect executable strings:

- Modern interpolation: \`<<lookup_user.email>>\`
- Modern formula: \`<<UPCASE(lookup_user.email)>>\` or \`=SIZE(receive_alert.body.alerts)\`
- Legacy path: \`{{.lookup_user.email}}\`
- Legacy raw Liquid: \`{% liquid ... %}\`
- Credential: \`<<CREDENTIAL.api_key>>\` or a \`CREDENTIAL\` integration input
- Resource: \`<<RESOURCE.service_url>>\`
- Marketplace input: \`<<INPUT.channel_user_id>>\` bound to \`action_inputs\`

Never emit literal values from fields named \`secret\`, \`password\`, \`token\`, or similar.

## Transform Modes

Common \`Agents::EventTransformationAgent\` modes:

| \`options.mode\`            | Structural meaning                          |
| ------------------------- | ------------------------------------------- |
| \`message_only\`            | Emit \`options.payload\` or \`options.message\` |
| \`explode\`                 | Emit one event per collection item          |
| \`delay\`                   | Wait before emitting                        |
| \`extract\`                 | Regex extraction                            |
| \`implode\`                 | Correlate prior exploded events             |
| \`deduplicate\`, \`throttle\` | Retain state across events or runs          |

## Schema Drift

Research found legacy corpus exports at \`schema_version: 3\` and a live export at version 30. Version 18 appears in
historical examples but is not a universal contract.

- Accept positive integer versions for structural analysis.
- Do not infer missing fields solely from the version number.`;

export const TINES_TRIGGER_SELECTION = `# Trigger Selection

Do not assume every Tines Webhook must become \`manual\` or \`alert\`. Kibana supports several event-driven trigger
families, and availability depends on the target version and feature state.

## Contents

- Discover Available Triggers
- Analyze a Tines Webhook
- High-Confidence Inference
- Handoff to Action mapping
- Fidelity

## Discover Available Triggers

1. A non-empty \`schedule\` is \`scheduled\`.
2. \`Agents::TriggerAgent\` is a Condition Action. Leave it out of \`triggers\`.
3. Another source, such as an incomplete export or a sub-story input, is not a Webhook.

The
[Elastic event-driven triggers documentation](https://www.elastic.co/docs/explore-analyze/workflows/triggers/event-driven-triggers)
currently describes 22 event ids across these families:

- \`workflows.failed\`
- Cases: \`cases.caseCreated\`, \`cases.caseUpdated\`, \`cases.caseStatusUpdated\`, \`cases.attachmentsAdded\`, and
  \`cases.commentsAdded\`
- Entity store: \`entityStore.entityAssetCriticalityUpdated\` and \`entityStore.entityRiskScoreChanged\`
- Alert episodes: activated, deactivated, snoozed, unsnoozed, acknowledged, unacknowledged, assigned, unassigned, and
  tagged
- Rule lifecycle: created, updated, deleted, enabled, and disabled

This count is documentation context, not the catalog.

## Analyze a Tines Webhook

Inspect more than the Action type:

1. Read the Webhook Action name, description, path, and option keys.
2. Inspect the shape of sample event data when the export includes it.
3. Inspect direct descendants and their references to the Webhook output.
4. Inventory field names used downstream.
5. Compare those fields with each available trigger's \`eventContextSchema\`.
6. Keep \`manual\` as the fallback for arbitrary external webhook bodies.

Use source/payload evidence, not destination behavior. A Webhook followed by \`cases.createCase\` is not necessarily a
Cases trigger; it may create a case in response to a Security alert.

## High-Confidence Inference

Resolve the trigger without asking only when:

- Exactly one available trigger is a high-confidence semantic match.
- Its \`eventContextSchema\` supplies every source field required downstream, or the mapping for those fields is explicit.
- The trigger preserves when the Tines story fires.
- No external relay is still required.

Record the selected trigger and evidence in the fidelity report.

### Security alert

Select the target's Security/Kibana alert trigger directly when the Webhook clearly receives an alert or rule-action
payload. Strong evidence includes:

- A source name or path such as \`Receive Alert\`, \`Security Alert\`, \`Detection Alert\`, or \`Rule Alert\`.
- Payload fields such as \`alertId\`, \`alertName\`, \`alerts\`, \`signal_ids\`, \`kibana.alert.*\`, or rule metadata.
- Downstream Actions that acknowledge alert ids, attach triggering alerts to cases, or read the alert/rule context.

Map confirmed fields to the discovered alert \`eventContextSchema\` under \`event.*\`. Do not create manual inputs that
duplicate the event payload.

After selecting \`alert\`, record the full event schema inventory from that call's \`eventContextSchema\`, including every
array-typed field. Confirm \`alerts\` is an array. The array is delivered once per rule execution. One explode over
\`event.alerts\` is the loop. Reuse an existing explode over that array, and read per-alert fields from \`foreach.item\`. Do
not read \`event.alerts[0]\`. Follow [Graph Conversion Rules](graph-conversion-rules.md): an explode over \`body.alerts\`
stays a \`foreach\` over \`event.alerts\`. Add a new \`foreach\` only around post-trigger steps that read per-alert fields and
are not already inside that explode. Leave batch work outside it. Do not treat the alert trigger as per-alert fan-out,
and do not wrap the post-trigger graph in a second \`foreach\`.

### Workflow failure

Select \`workflows.failed\` when the source and downstream references clearly describe a failed Workflow execution and use
fields such as \`workflow\`, \`execution\`, \`error\`, \`failedAt\`, or \`stepName\`.

### Cases

Select the narrowest Cases trigger only when the Webhook receives a case lifecycle event:

| Evidence                                             | Candidate                 |
| ---------------------------------------------------- | ------------------------- |
| New case and \`caseId\`/\`owner\`                        | \`cases.caseCreated\`       |
| General update and \`updatedFields\`                   | \`cases.caseUpdated\`       |
| Status transition and \`previousStatus\`/\`status\`      | \`cases.caseStatusUpdated\` |
| New attachments and \`attachmentIds\`/\`attachmentType\` | \`cases.attachmentsAdded\`  |
| New comments and \`commentIds\`                        | \`cases.commentsAdded\`     |

Do not select a Cases trigger merely because the story creates or updates a case downstream.

### Entity store

Select an entity-store trigger only when source data represents the corresponding change:

- \`entityId\`, \`entityType\`, and \`criticalityLevel\` → \`entityStore.entityAssetCriticalityUpdated\`
- \`entityId\`, \`entityType\`, \`score\`, \`previousScore\`, \`delta\`, or \`direction\` → \`entityStore.entityRiskScoreChanged\`

### Alert and rule lifecycle

Consider experimental alert episode or rule lifecycle triggers only when the target exposes the feature and the Tines
source describes that exact lifecycle transition. Do not replace an ordinary Security rule alert with an experimental
rule-created or episode-updated event.

## Handoff to Action mapping

Pass the selected trigger's \`eventContextSchema\` inventory into primitive mapping. The inventory lists every \`event.*\`
field name and type, including arrays, from that call.

Before a read-only \`kibana.request\`, \`elasticsearch.*\`, or \`http\` step, list the fields later steps consume from that
Action. Omit the step when every consumed field is already on the inventory. Classify the omitted Action as \`translated\`
with reason "eliminated; fields present on \`event.*\`". Omit a \`JSON_PARSE\` the same way when its only job is to unpack a
webhook body the trigger already exposes as \`event.*\`.

Keep the fetch when any consumed field is absent, such as a rule schedule, actions, or params. On the alert trigger,
\`event.rule\` exposes \`id\`, \`name\`, \`tags\`, \`consumer\`, \`producer\`, and \`ruleTypeId\`. Fields such as \`rule.url\` and
\`alert.action_group_name\` are not on that schema. Leave them as degradations. Do not add a rule-details fetch to
discover fields the event schema does not list.

When downstream steps need only the rule name, use \`event.rule.name\`. Do not emit
\`GET /api/alerting/rule/{{ event.rule.id }}\`.

## Fidelity

- Mark a unique, schema-compatible native event trigger as \`translated\`.
- Mark \`manual\` plus an external relay as \`partial\`.
- Mark a preview or experimental trigger as \`partial\` and state the feature dependency.
- Mark the source \`untranslatable\` when no available trigger or approved relay can reproduce it.`;

export const TINES_GRAPH_CONVERSION_RULES = `# Graph Conversion Rules

Tines exports a flat directed graph. Kibana Workflows nests control flow. Use graph evidence to preserve the number,
ordering, and scope of side effects.

## Contents

- Invariants
- Fan-out
- Fan-in Joins
- Explode Scope
- Polling Cycles
- Other Cycles
- Disabled Actions
- Failure Edges
- Review Checklist

## Invariants

1. Never duplicate a side-effecting Action.
2. Never move a side effect across a Condition unless all original paths executed it.
3. Preserve per-item execution scope.
4. Preserve polling bounds and delay placement.

Treat HTTP mutations, email, notifications, case operations, indexing, sub-workflow execution, AI calls, and user-input
gates as side effects unless proven read-only.

## Fan-out

Use sequential steps when branch ordering is observable or one branch reads another branch's output. Use \`parallel\` only
when:

- Branches are independent.
- No branch depends on sibling output.
- Concurrent side effects match the Tines behavior.
- The target reports a compatible \`parallel\` schema.

Conditional fan-out becomes one guarded subtree per condition. Preserve \`DEFAULT\`, \`NO_MATCH\` (\`link_type: secondary\`),
and failure-edge semantics. A Condition with only a success link drops non-matching events; omit \`else\` rather than
inventing a no-op branch.

## Fan-in Joins

A node with indegree greater than one is a join. Do not copy the join node into every nested branch.

### Hoist-and-gate

1. Find the nearest common dominator of the incoming paths.
2. Emit each branch under that dominator.
3. Record branch completion or output in \`data.set\`.
4. Hoist the joined descendant after the branch structures.
5. Gate the descendant with the same arrival semantics as Tines.

For a join that runs after either branch, gate on OR. For one that waits for all branch events, gate on AND and verify
that the Tines story really correlates those events.

If the join cannot be represented without durable event correlation, classify it as untranslatable. Do not simulate
cross-run state with execution-local variables.

## Explode Scope

An explode Action emits one event per item. Find the dominated subtree:

1. Start at the explode node.
2. Follow all outgoing paths.
3. Stop a path at the next join not dominated exclusively by the explode node.
4. Put every node before that boundary inside one \`foreach\`.
5. Hoist the boundary and its descendants.

Use \`"\${{ ... }}"\` for the collection and \`foreach.item\` inside the body. Preserve nested explode scopes as nested
\`foreach\` steps, but verify how outer values remain addressable.

Keep the \`foreach\`. Collapse an explode only when both proofs exist:

1. The selected trigger's event schema shows the exploded path is not an array field on \`event.*\`.
2. Every node in the explode scope is a read or aggregation with no per-item side effect.

HTTP mutations, notifications, case operations, email, indexing, AI calls, and \`workflow.execute\` forbid collapse.
Selecting a trigger type never proves single-item delivery.

The alert trigger delivers \`event.alerts\` as an array once per rule execution. An explode over \`body.alerts\` stays
\`foreach: "\${{ event.alerts }}"\`, and each alert's fields are read from \`foreach.item\`, not from \`event.*\`.

## Polling Cycles

Classify a strongly connected component as a polling candidate only when all conditions hold:

- Exactly one cycle-forming back-edge exists in the reducible loop.
- When any edge enters the component from outside, exactly one component node has an outside predecessor. A closed loop
  with no outside edge remains eligible.
- The component contains an HTTP or equivalent read step.
- It contains an \`Agents::TriggerAgent\` exit Condition.
- The back-edge source is a delay or Condition path.
- One Condition rule in the component compares a counter or iteration path to a single positive number (integer or
  numeric string). A missing or ambiguous comparison is not a bound.
- No Action in the loop requires cross-run correlation.

Map a confirmed candidate to \`while\`:

- Preserve whether the first check occurs before or after the first delay.
- Use the original exit condition.
- Preserve the original poll interval.
- Keep every loop-carried value in an explicit variable.

Treat the conversion as partial unless event-carrying and termination behavior are proven equivalent.

## Other Cycles

Self-loops, multiple back-edges, cycles with several entries, and cycles without a bound are unsupported.

Never add an arbitrary iteration limit.

## Disabled Actions

Exclude disabled Actions and incident links from executable graph analysis. Report each disabled Action.

## Failure Edges

Map a failure edge to \`on-failure.fallback\` only when it is scoped to one step. If several Actions share a failure
branch, hoist it under the nearest common enclosing structure and verify the selected Workflow failure semantics.

Do not use \`continue: true\` merely to mimic an outgoing failure link; it can let a workflow report false success.

## Review Checklist

- Every join has an explicit arrival policy.
- Every explode has a documented scope boundary.
- Every collapsed explode cites a non-array \`event.*\` field and the absence of per-item side effects.
- Every cycle has a strongly connected component and classification.
- Every side effect has the same multiplicity as the source story.
- Every hoisted step has all required inputs available.`;

export const TINES_PRIMITIVE_MAPPING = `# Primitive Mapping

Choose the nearest Kibana primitive by behavior, not by Tines Action shape. Choose an external service with
[Connectors](connectors.md). This file chooses the step type and the Tines fields it consumes.
Do
not infer parameter names from the step label or the Tines action name. A name such as \`postBlockkit\` does not imply a
\`blocks\` array. YAML in this file illustrates the Tines mapping.

## Contents

- Action Mapping
- Translate Intent
- Webhook Triggers
- HTTP Requests
  - Omit reads the trigger already supplies
  - Request shape
  - Marketplace HTTP templates
  - Deprecated and workflow-unsafe Kibana routes
- Conditions
- Event Transforms
- Polling Cycles
- AI Actions
- Send to Story and Email
- References and Formulas

## Action Mapping

| Tines Action                                         | Kibana target                                 | Fidelity notes                                                    |
| ---------------------------------------------------- | --------------------------------------------- | ----------------------------------------------------------------- |
| Scheduled Action                                     | \`scheduled\` trigger                           | Convert an interval directly; convert calendar schedules to RRule |
| HTTP Request                                         | Purpose-built connector or \`http\`             | Follow \`connectors.md\`; use \`http\` only when no primitive exists  |
| Condition (\`Agents::TriggerAgent\`)                   | Step-level \`if\`, \`if\`, or \`switch\`            | It is not a workflow trigger                                      |
| Event Transform \`message_only\`                       | \`data.set\`                                    | Values become \`variables.*\` and step output                       |
| Event Transform \`explode\` or \`loop\`                  | \`foreach\`                                     | Wrap the dominated downstream subtree                             |
| Event Transform \`delay\`                              | \`wait\`                                        | Preserve whether delay occurs before the first poll               |
| Send to Story                                        | \`workflow.execute\`                            | Requires the id of an existing saved workflow                     |
| AI Agent                                             | \`ai.prompt\` or \`ai.agent\` after discovery     | Tool bindings and agent ids usually make this partial            |
| Polling cycle                                        | Bounded \`while\`                               | Use only for a recognized polling pattern                         |

## Translate Intent

Do not preserve inefficient Tines structure when a native operation has the same observable behavior:

- Replace a loop that only fetches, filters, groups, or counts Elasticsearch data with one \`elasticsearch.request\`
  aggregation only when the trigger schema proves the exploded path is not still an array on \`event.*\`.
- Keep \`foreach\` when each item causes an API mutation, notification, case operation, or other side effect.
- Prefer \`elasticsearch.*\` for Elasticsearch, \`kibana.request\` for a Kibana API, and registered connector actions for
  supported external services.
- Map marketplace HTTP Actions from the destination URL and \`integrations[].action_inputs\`, not from \`options.local\`.
- Never duplicate a side-effecting Action when graph branches rejoin.

## Webhook Triggers

- Use an available alert trigger directly when source and downstream fields clearly represent a Kibana Security alert or
  rule-action payload.
- Consider \`workflows.failed\`, Cases, entity-store, and alert/rule lifecycle triggers when their event schemas match the
  source semantics.
- Use \`manual\` for an arbitrary external webhook body only after ruling out a native event trigger.

## HTTP Requests

### Omit reads the trigger already supplies

Before emitting \`kibana.request\`, \`elasticsearch.*\`, or \`http\` that only reads data, compare the fields later steps
consume from that Action with the trigger schema inventory from trigger selection.

- If every consumed field is already on \`event.*\`, omit the step. Classify it \`translated\` with reason "eliminated;
  fields present on \`event.*\`".
- Apply the same omission to a \`JSON_PARSE\` whose only job is to unpack a webhook body the selected trigger already
  exposes as \`event.*\`.
- Keep the fetch when any consumed field is absent, including a rule schedule, actions, and params. On the alert
  trigger, \`event.rule\` exposes \`id\`, \`name\`, \`tags\`, \`consumer\`, \`producer\`, and \`ruleTypeId\`. A missing field such as
  \`rule.url\` or \`alert.action_group_name\` stays a degradation. Do not add a fetch to discover fields the event schema
  does not list.

When the consumed field is the rule name, reference \`{{ event.rule.name }}\`. Do not emit
\`GET /api/alerting/rule/{{ event.rule.id }}\`.

### Request shape

Follow [Connectors](connectors.md) before emitting \`http\`. The native \`http\` step has two modes, described in
[HTTP actions](https://www.elastic.co/docs/explore-analyze/workflows/steps/external-systems-apps#http-actions).

- For an authenticated request, set \`connector-id\` to a configured HTTP connector. The connector stores the base URL,
  authentication, and secrets. Append any remainder of the URL in \`with.path\`. \`with.path\` is optional:

\`\`\`yaml
- name: call_service
  type: http
  connector-id: REPLACE_ME_service_connector
  with:
    method: POST
    path: "/v1/items"
    headers:
      Content-Type: "application/json"
    body:
      item: "{{ steps.prepare.output.item }}"
\`\`\`

- For a request that does not need connector-managed secrets, omit \`connector-id\` and set the full URL in \`with.url\`.
  \`with.url\` is required when \`connector-id\` is omitted. Do not place secrets in the workflow YAML:

\`\`\`yaml
- name: check_public_status
  type: http
  with:
    method: GET
    url: "https://status.example.com/api/status"
\`\`\`

- Do not put an HTTP \`connector-id\` on a purpose-built step.

Map Tines options as follows:

| Tines option                 | Kibana field                                                      |
| ---------------------------- | ----------------------------------------------------------------- |
| \`url\`                        | \`with.url\`, or split into connector base URL + \`with.path\`        |
| \`method\`                     | \`with.method\`, uppercased                                         |
| \`headers\`                    | \`with.headers\` after removing credential values                   |
| \`payload\`                    | \`with.body\`                                                       |
| \`content_type\`               | \`Content-Type\` header when the step schema has no dedicated field |
| \`retries\`, \`retry_on_status\` | \`on-failure.retry\` after checking the current schema              |

When the destination is Slack, Cases, Jira, VirusTotal, or another registered service, follow
[Connectors](connectors.md). Do not treat an example type from this file as available.

### Marketplace HTTP templates

Tines Elastic, Slack, and VirusTotal templates store user configuration in \`integrations[].action_inputs\` and set
\`options.payload\` to \`=LOCAL.final_payload\` or \`=INPUT.query\`. Map from the destination URL and those action inputs.

Do not translate \`REJECT\`/\`LAMBDA\`/\`TYPE\` under \`options.local\` when the action inputs already supply those fields.

\`INPUT.elastic_domain\` and \`CREDENTIAL.elastic.metadata.kibana_url\` name the Kibana base URL. Never copy the secret. Map
that URL to a \`const\` only when a step needs it explicitly. \`kibana.request\` does not take \`connector-id\`. Omit it,
including \`REPLACE_ME_kibana_connector\`.

Probe for a purpose-built Detection Engine search step first. If none exists, emit \`kibana.request\` for
\`POST /api/detection_engine/signals/search\`. Keep a \`/s/{spaceId}\` prefix when the Tines URL has one. Do not invent
\`/s/default\`. Do not copy \`Authorization\` or \`kbn-xsrf\`. Omit \`connector-id\`. Use uppercase \`POST\`. Classify the path
\`translated\`. Downstream \`steps.<name>.output.hits.hits\` stays valid, including \`SIZE(...body.hits.hits)\` rewrites.
Aggregation bodies still read \`aggregations\`.

\`\`\`yaml
- name: find_and_or_aggregate_detection_alerts
  type: kibana.request
  with:
    method: POST
    path: "/api/detection_engine/signals/search"
    body:
      query:
        term:
          host.name: "{{ foreach.item.host.name }}"
      size: 100
\`\`\`

When the Tines URL contains \`/s/{spaceId}\`, set \`path\` to \`/s/{spaceId}/api/detection_engine/signals/search\`.

Use \`elasticsearch.search\` or \`elasticsearch.request\` on \`.alerts-security.alerts-<spaceId>\` only when the user
explicitly asks for a raw index read. Take \`spaceId\` from \`/s/{spaceId}\` in the Tines URL. When the URL has no space
prefix, use \`default\` only for that raw index. Classify that row \`translated\`.
\`POST /api/detection_engine/signals/search\` checks Kibana Security privileges such as Rules: Read. Direct index access
checks Elasticsearch index privileges on that hidden index and does not check Rules: Read. A workflow identity can pass
one check and fail the other.

- Hits-only Query input (\`query\`, \`size\`, \`sort\`, \`_source\`): \`elasticsearch.search\`. Downstream \`hits.hits\` stays
  valid, including \`SIZE(...body.hits.hits)\` rewrites.

\`\`\`yaml
- name: find_detection_alerts_raw_index
  type: elasticsearch.search
  with:
    index: .alerts-security.alerts-<spaceId>
    query:
      term:
        host.name: "{{ foreach.item.host.name }}"
    size: 100
    sort:
      - "@timestamp": "desc"
\`\`\`

- Body with \`aggs\`, \`runtime_mappings\`, or other DSL that \`elasticsearch.search\` rejects: \`elasticsearch.request\` with
  \`POST /.alerts-security.alerts-<spaceId>/_search\`. Downstream reads \`aggregations\`, not only \`hits.hits\`.

\`\`\`yaml
- name: aggregate_detection_alerts_raw_index
  type: elasticsearch.request
  with:
    method: POST
    path: "/.alerts-security.alerts-<spaceId>/_search"
    body:
      size: 0
      aggs:
        by_host:
          terms:
            field: "host.name"
\`\`\`

- Keep \`foreach\` when each item later mutates, escalates, or notifies. Only the inner search step changes. Collapse to
  one aggregation only when both are true: the selected trigger schema proves the exploded path is not an array field on
  \`event.*\`, and the explode body only reads and aggregates with no per-item side effect. Emitting \`kibana.request\` for
  the inner search does not remove the loop.

Probe for a purpose-built isolate action. If none exists, use \`kibana.request\` for \`POST /api/endpoint/action/isolate\`.
Omit \`connector-id\`. Do not invent an isolate connector type that the target schema does not report.

Map a Cases POST from Title, Description, Owner, Severity, Tags, and Settings action inputs to \`cases.createCase\`. Never
copy the Tines Connector object (\`id\`/\`name\`/\`type\`/\`fields\`) into \`with.connector\`. Omit \`connector-id\` when that input
is \`none\` / \`.none\` (typical Security case with no external push). Keep \`settings.syncAlerts\` and \`tags\` in \`with\` when
present. \`owner\` is required on \`createCase\`; it is not allowed on \`addAlerts\` alert items.

\`\`\`yaml
- name: create_a_case
  type: cases.createCase
  with:
    title: "Alert: {{ event.rule.name }} on {{ foreach.item.host.name }}"
    description: "{{ event.rule.name }}"
    severity: "{{ foreach.item.kibana.alert.severity }}"
    owner: securitySolution
    settings:
      syncAlerts: true
    tags: []
\`\`\`

If the Connector input is a real connector id, set top-level \`connector-id\` as a sibling of \`type\`, never inside \`with\`.
Discover the instance; otherwise use \`REPLACE_ME_*\`:

\`\`\`yaml
- name: create_a_case
  type: cases.createCase
  connector-id: REPLACE_ME_external_case_connector
  with:
    title: "..."
    description: "..."
    owner: securitySolution
\`\`\`

When a later Cases action needs the created case id, use the nested case output. Map a Cases comment with \`type: alert\`
to \`cases.addAlerts\` with an \`alerts\` list; do not paste the Tines REST comment JSON into \`with\`:

\`\`\`yaml
- name: add_alert_to_case
  type: cases.addAlerts
  with:
    case_id: "{{ steps.create_a_case.output.case.id }}"
    alerts:
      - alertId: "{{ foreach.item._id }}"
        index: "{{ foreach.item._index }}"
        rule:
          id: "{{ event.rule.id }}"
          name: "{{ event.rule.name }}"
\`\`\`

- \`alerts\` is a list. Nest \`rule.id\` and \`rule.name\` on each list item at the same indent as \`alertId\` and \`index\`.
- Do not copy Cases REST comment fields \`owner\` or \`type\` onto alert items or onto \`alerts\`.
- Use \`case_id\`, not \`case-id\`.
- Do not use \`{{ steps.create_a_case.output.id }}\`. Preserve
  \`output.case.id\`.

### Deprecated and workflow-unsafe Kibana routes

Do not emit the migration routes below. A Kibana API page that still lists a path is not proof that \`kibana.request\` can
call it. Keep \`POST /api/detection_engine/signals/search\` on \`kibana.request\`, as specified above.

- Never emit the signals migration routes: \`POST /api/detection_engine/signals/migration\`,
  \`POST /api/detection_engine/signals/finalize_migration\`, \`GET /api/detection_engine/signals/migration_status\`, and the
  plural \`/migrations\` forms.
- Rewrite \`.siem-signals-*\` to \`.alerts-security.alerts-<spaceId>\`. Take \`spaceId\` from \`/s/{spaceId}\` in the Tines URL.
  When the URL has no space prefix, use \`default\`.
- Before any \`kibana.request\`, if the URL is a Kibana proxy for an Elasticsearch read or aggregation, use
  \`elasticsearch.*\` instead. Do not apply this to \`POST /api/detection_engine/signals/search\`, with or without a
  \`/s/{spaceId}\` prefix. That path stays \`kibana.request\` unless the user explicitly asks for a raw index read.

In the fidelity report, classify the default signals-search \`kibana.request\` as \`translated\`. Classify a raw index read
\`translated\` as well.

## Conditions

Join Tines \`rules[]\` according to \`must_match\`:

- Missing \`must_match\` or a value equal to the rule count means AND.
- \`must_match: 1\` means OR.

| Tines rule                     | Condition form                                                               |
| ------------------------------ | ---------------------------------------------------------------------------- |
| \`field==value\`                 | equality or KQL \`field: "value"\`                                             |
| \`field!=value\`                 | inequality or KQL \`not field: "value"\`                                       |
| \`field<value\`, \`<=\`, \`>\`, \`>=\` | native comparison in \`\${{ }}\` or supported KQL comparison                    |
| \`in\`, \`not in\`                 | membership expression or KQL value set                                       |
| \`regex\`, \`!regex\`              | discovered regex data step, ES\\|QL GROK/DISSECT, or user-selected workaround |

Guard one ordinary step with step-level \`if\` when the target schema supports it:

\`\`\`yaml
- name: notify_high_risk
  type: slack2.sendMessage
  connector-id: REPLACE_ME_slack_connector
  if: "\${{ steps.score.output.value >= 80 }}"
  with:
    channel: "REPLACE_ME_channel"
    text: "High-risk result"
\`\`\`

Use a nested \`if\` for multiple child steps or an \`else\` branch:

\`\`\`yaml
- name: route_result
  type: if
  condition: "\${{ steps.lookup.output.found }}"
  steps:
    - name: set_found
      type: data.set
      with:
        status: "found"
  else:
    - name: set_missing
      type: data.set
      with:
        status: "missing"
\`\`\`

Use \`switch\` for distinct named branches; verify that the target uses \`match\` rather than \`case\`.

A Condition with no \`NO_MATCH\` / \`secondary\` outgoing link drops non-matching events. Do not invent an \`else\` step for
that implicit drop. Convert \`message_only\` "close as false positive" Actions as \`data.set\`; do not add a Detection
Engine status call the export does not make.

## Event Transforms

Map \`message_only\` payload keys to \`data.set\`. Read \`options.payload\` when present; otherwise \`options.message\`:

\`\`\`yaml
- name: prepare_message
  type: data.set
  with:
    summary: "Result: {{ steps.lookup.output.result }}"
    records: "\${{ steps.lookup.output.records }}"
\`\`\`

Map explode or loop behavior to \`foreach\`. Put every Action that Tines reruns per emitted event inside the loop. The
\`http\` step below is the shape to use only after [Connectors](connectors.md) returns no primitive:

\`\`\`yaml
- name: each_record
  type: foreach
  foreach: "\${{ steps.lookup.output.records }}"
  steps:
    - name: send_record
      type: http
      connector-id: REPLACE_ME_service_connector
      with:
        method: POST
        path: "/records"
        body: "\${{ foreach.item }}"
\`\`\`

Do not attach \`foreach\` to \`data.set\`; lift it to an enclosing control-flow step. When explode sets \`to\`, the item is
that wrapper key in Tines (\`each_alert.individual_alert\`). In Kibana use \`foreach.item\` for the element itself, or
\`foreach.item.<to>\` only if the collection values are objects that already contain that key.

## Polling Cycles

The \`http\` poll below applies only after [Connectors](connectors.md) returns no
primitive for that endpoint:

\`\`\`yaml
- name: poll_until_complete
  type: while
  condition: "\${{ variables.complete == false }}"
  max-iterations:
    limit: 20
    on-limit: fail
  steps:
    - name: wait_before_poll
      type: wait
      with:
        duration: "30s"
    - name: poll_status
      type: http
      connector-id: REPLACE_ME_service_connector
      with:
        method: GET
        path: "/jobs/{{ inputs.job_id }}"
    - name: set_completion
      type: data.set
      with:
        complete: '\${{ steps.poll_status.output.status == "complete" }}'
\`\`\`

## AI Actions

Discover \`ai.prompt\`, \`ai.agent\`, \`ai.classify\`, and \`ai.summarize\`. A model-provider action follows
[Connectors](connectors.md). Do not emit \`http\` for Bedrock, Gemini, or another provider when that lookup returns a
step.

- Use \`ai.prompt\` for a single prompt with no Tines tool bindings.
- Treat Tines tool bindings as partial until each tool is mapped.
- Emit every \`configParams\` key from the exact \`ai.agent\` definition at the top level, as a sibling of \`type\`. Do not
  place those keys under \`with\`. The example below illustrates a typical shape. If the live definition omits or adds a
  key, follow the definition.

\`\`\`yaml
- name: investigate_alert
  type: ai.agent
  agent-id: REPLACE_ME_agent_id
  with:
    message: "Investigate {{ steps.get_alert.output | json }}"
\`\`\`

## Send to Story and Email

\`workflow.execute\` needs the id of a previously saved workflow:

\`\`\`yaml
- name: run_subworkflow
  type: workflow.execute
  with:
    workflow-id: REPLACE_ME_workflow_id
    inputs: "\${{ steps.prepare.output }}"
\`\`\`

The placeholder belongs on \`connector-id\` only.

\`\`\`yaml
- name: send_email
  type: email
  connector-id: REPLACE_ME_email_connector
  with:
    to:
      - "recipient@example.com"
    subject: "Workflow result"
    message: "{{ steps.prepare_message.output.summary }}"
\`\`\`

## References and Formulas

| Tines                                        | Kibana                                                     |
| -------------------------------------------- | ---------------------------------------------------------- |
| \`<<Lookup User.email>>\`                      | \`{{ steps.lookup_user.output.email }}\`                     |
| Whole object \`<<Lookup User.record>>\`        | \`\${{ steps.lookup_user.output.record }}\`                   |
| \`{{.lookup_user.email}}\`                     | \`{{ steps.lookup_user.output.email }}\`                     |
| \`<<CREDENTIAL.api_key>>\`                     | connector requirement; never inline                        |
| \`<<CREDENTIAL.elastic.metadata.kibana_url>>\` | connector base URL or \`consts.kibana_url\`; never inline    |
| \`<<INPUT.slack_credential>>\`                 | CREDENTIAL-typed action input; same connector rule         |
| \`<<RESOURCE.service_url>>\`                   | user-selected \`inputs.service_url\` or \`consts.service_url\` |

Common formula translations:

| Tines                       | Liquid                          |
| --------------------------- | ------------------------------- |
| \`UPCASE(x)\` / \`DOWNCASE(x)\` | \`x \\| upcase\` / \`x \\| downcase\` |
| \`SIZE(x)\`                   | \`x \\| size\`                     |
| \`JOIN(x, ",")\`              | \`x \\| join: ","\`                |
| \`SPLIT(x, ",")\`             | \`x \\| split: ","\`               |
| \`DEFAULT(x, y)\`             | \`x \\| default: y\`               |
| \`JSON_PARSE(x)\`             | \`x \\| json_parse\`               |
| \`PLUS(x, 1)\`                | \`x \\| plus: 1\`                  |
| \`DATE(x, format)\`           | \`x \\| date: format\`             |

Do not infer an equivalent solely from a similar name.`;

export const TINES_EXPRESSION_DIALECTS = `# Expression Dialects

Tines exports contain modern interpolation, legacy path syntax, and raw Liquid. Detect every dialect before rewriting.
Do not apply a global delimiter replacement.

## Contents

- Detection
- Stable Names
- Modern References
- Legacy References
- Raw Liquid
- Formula Calls
- Native Values and Rendered Strings
- Conditions
- Trigger Data
- Unresolved References

## Detection

Inspect every string recursively:

| Marker                      | Dialect           |
| --------------------------- | ----------------- |
| \`<<...>>\`                   | Modern Tines      |
| \`{{.path}}\`                 | Legacy Tines path |
| \`{% liquid ... %}\`          | Raw Liquid block  |
| More than one marker family | Mixed             |
| No marker                   | None              |

Report one of \`modern\`, \`legacy\`, \`mixed\`, or \`none\`. A mixed story requires per-expression conversion.

## Stable Names

Slugs are lowercase snake_case, unique, and deterministic.

Examples:

| Action name                                | Possible stable slug |
| ------------------------------------------ | -------------------- |
| \`Lookup User\`                              | \`lookup_user\`        |
| \`Lookup-User\` when downstream of the first | \`lookup_user\`        |
| Earlier colliding \`Lookup User\`            | \`lookup_user_2\`      |
| \`1. Receive Alert\`                         | \`_1_receive_alert\`   |

## Modern References

Modern Tines references use \`<<...>>\`:

\`\`\`text
<<Lookup User.email>>
<<CREDENTIAL.service_api_key>>
<<RESOURCE.allowed_domains>>
\`\`\`

Rewrite an Action reference:

\`\`\`text
<<Lookup User.email>>
\`\`\`

as rendered text:

\`\`\`liquid
{{ steps.lookup_user.output.email }}
\`\`\`

or, when the entire value must remain native:

\`\`\`liquid
\${{ steps.lookup_user.output.email }}
\`\`\`

Do not rewrite \`CREDENTIAL.*\` to a step output. Record a connector requirement.
Rewrite \`INPUT.*\` through the matching \`integrations[].action_inputs\` entry: a
\`CREDENTIAL\` input is a connector; a domain or URL input is a connector base URL or \`const\`; other values become step
\`with\` fields or \`data.set\` variables.

\`<<CREDENTIAL.name.metadata.kibana_url>>\` is still a credential-derived URL, not a step output. Use the Kibana connector
base URL.

## Legacy References

Legacy exports may contain:

\`\`\`liquid
{{.lookup_user.email}}
\`\`\`

Rewrite the path using the same Action slug:

\`\`\`liquid
{{ steps.lookup_user.output.email }}
\`\`\`

Legacy identifiers may already resemble slugs but must still be matched against Action names and any export slug
metadata.

## Raw Liquid

Raw blocks can contain assignments, filters, conditionals, loops, or Tines-specific drops:

\`\`\`liquid
{% liquid
assign email = lookup_user.email | downcase
echo email
%}
\`\`\`

Review the entire block. Rewrite addressable Action values through \`steps.<slug>.output\`. Then:

- Inline a simple supported filter chain.
- Move branching to Workflow \`if\` or \`switch\`.
- Move iteration to \`data.map\` or \`foreach\`.

Do not nest \`{% liquid %}\` mechanically inside Workflow \`\${{ }}\`.

## Formula Calls

A JSON-encoded integration \`value\` is decoded once
before that scan so \`\\u003c\\u003c\` becomes \`<<\`. Prose such as \`Check ID (C123)\` is not a formula.

Modern:

\`\`\`text
<<UPCASE(Lookup User.email)>>
\`\`\`

Candidate Liquid:

\`\`\`liquid
{{ steps.lookup_user.output.email | upcase }}
\`\`\`

Nested functions must preserve inside-out order:

\`\`\`text
<<DEFAULT(DOWNCASE(Lookup User.email), "unknown")>>
\`\`\`

Candidate Liquid:

\`\`\`liquid
{{ steps.lookup_user.output.email | downcase | default: "unknown" }}
\`\`\`

Tines and Liquid
may differ in null coercion, Unicode handling, argument order, regular expressions, numeric precision, and date time
zones.

## Native Values and Rendered Strings

Use \`{{ ... }}\` when interpolation forms text:

\`\`\`yaml
message: "Owner: {{ steps.lookup_user.output.email }}"
\`\`\`

Use \`"\${{ ... }}"\` when the expression is the entire scalar and must retain an array, object, number, boolean, or
string:

\`\`\`yaml
body: "\${{ steps.prepare.output.payload }}"
foreach: "\${{ steps.search.output.hits.hits }}"
\`\`\`

Quote \`\${{ }}\` in YAML to avoid parser ambiguity.

## Conditions

Do not wrap a whole Workflow condition in string-rendering Liquid when the step accepts a native expression:

\`\`\`yaml
condition: "\${{ steps.score.output.value >= 80 }}"
\`\`\`

Use KQL only when the selected control-flow schema expects KQL and the referenced context is available.

## Trigger Data

Tines source data does not automatically become Kibana event data.

- For \`alert\`, map confirmed fields to \`event\`.
- For \`manual\`, declare JSON Schema inputs and map to \`inputs\`.
- For \`scheduled\`, fetch or initialize the data explicitly.

Never rewrite a source Action mechanically to \`event\` without confirming the chosen trigger contract.

## Unresolved References

Do not emit a plausible but unverified path.`;

export const TINES_CONNECTORS = `# Connectors

Choose the Kibana step type for an external service, then bind the connector instance. Other references point here and
do not define a second order.

This file only chooses
the type and the instance. A missing instance does not change the type.

## Choose the type

Kibana registers connector step types
whether or not the user has created an instance. Keep the returned type unless a mandatory exception below names this
destination.

1. Slack \`https://slack.com/api/chat.postMessage\` must be \`slack2.sendMessage\`. Use \`slack_api.postMessage\` only when a
   \`.slack_api\` instance exists and no \`.slack2\` instance does.
2. Map Slack, Cases, and endpoint isolate by destination URL and action inputs, not by translating
   \`LOCAL.final_payload\`. Detection Engine search, isolate, and Cases field rules live in
   [Primitive Mapping](primitive-mapping.md).

The Action is \`translated\` when the native step is used. An \`outputSummary\` of \`any\` is not a reason to switch the step
to \`http\`.

## Bind the instance

1. If exactly one instance of that connector type exists, set \`connector-id\` to it.
2. A missing
   connector instance does not change the type and does not switch the step to \`http\`. Never invent a UUID or copy a
   Tines secret.
3. When \`connector-id\` is optional, set it only for a real external connector. Omit it when the Tines connector is
   \`none\`. That omission is not a missing instance. \`cases.createCase\` is optional: put a real id at the top level,
   never inside \`with\`.

A missing instance id is a separate partial dependency row.

## HTTP is the last resort

Use generic \`http\` only when the exact lookup returns no primitive step.`;

export const TINES_PITFALLS = `# Workflow Translation Pitfalls

Each rule captures a Tines
translation failure.

## Contents

- Control Flow
  - Do not force every Webhook into the same question
  - Distinguish \`data.map\` from \`foreach\`
  - Preserve the complete explode scope
  - Do not drop explode because the trigger is alert
- Connector and HTTP Fields
  - Connector ids are deployment-specific UUIDs
  - Match the step type to the connector type
  - Keep credentials out of YAML
  - Uppercase HTTP methods
- Tines Templates
  - Do not translate marketplace LOCAL scaffolding
  - Map endpoint isolate by URL
  - Call the signals search route through \`kibana.request\`
  - Convert only the close-alert behavior the export actually performs
  - Omit \`with.connector\` on \`cases.createCase\`
  - Nest \`rule\` inside each \`cases.addAlerts\` item
  - Do not fetch trigger data that is already on \`event.*\`
- Final Checklist

## Control Flow

### Do not force every Webhook into the same question

**Why it bites:** Kibana supports workflow-failure, Cases, entity-store, alert, and alert/rule lifecycle events.

**Fix:** Follow \`trigger-selection.md\`. Select a unique high-confidence native trigger directly when its event schema
provides the fields used downstream.

### Distinguish \`data.map\` from \`foreach\`

**Rule:** A \`data.map\` expression uses its local bare \`item\`; a \`foreach\` body uses \`foreach.item\`.

**Why it bites:** The two step families expose different evaluation scopes.

### Preserve the complete explode scope

**Rule:** Put the full dominated downstream subtree under \`foreach\`.

**Why it bites:** Wrapping only the first Action emits later side effects once instead of once per Tines event.

**Fix:** Use graph dominators and the next join boundary. Never duplicate a side-effecting join descendant.

### Do not drop explode because the trigger is alert

**Rule:** Keep an explode as \`foreach\` unless the fidelity report cites both proofs: the exploded path is not an
array-typed field on \`event.*\`, and the explode scope has no per-item side effect.

**Why it bites:** The alert trigger fires once per rule execution and delivers \`event.alerts\` as an array. Treating that
trigger as per-alert fan-out, then collapsing the explode, runs case creation, comments, and notifications once for the
whole payload.

**Fix:** Read the selected trigger's event schema before dropping a loop. Explode over \`body.alerts\` stays one \`foreach\`
over \`event.alerts\`, and per-alert fields come from \`foreach.item\`. Do not read \`event.alerts[0]\`.
HTTP mutations, notifications, case operations, email, indexing, AI
calls, and \`workflow.execute\` forbid collapse even when the inner step is an Elasticsearch read.

## Connector and HTTP Fields

### Connector ids are deployment-specific UUIDs

**Why it bites:** Display names and ids from another cluster are invalid. Made-up UUIDs look real and hide incomplete
configuration.

**Fix:** When exactly one instance exists, use it.
State that a real id is a per-cluster UUID, and retain the connector requirement in the fidelity
report.

### Match the step type to the connector type

**Rule:** Follow [Connectors](connectors.md). Emit the primitive the
exact step lookup returns. A missing connector instance does not switch the step to \`http\`.

**Why it bites:**
Picking one instance when several exist binds the wrong connector.

**Fix:** Emit the type the exact lookup returns. Set \`connector-id\` when exactly one instance of that type exists.
Use \`http\` only when the exact lookup returns no primitive.

### Keep credentials out of YAML

**Rule:** Convert \`CREDENTIAL.*\` to a connector requirement.

**Why it bites:** Tines exports identify credentials by reference; inventing a literal can leak or misroute a secret.

**Fix:** When exactly one instance exists, select it.

For \`.http\` connectors, verify the connector schema. Observed forms use secret \`user\` rather than \`username\`, and bearer
values in \`secretHeaders\`; do not assume a generic Bearer auth field.

### Uppercase HTTP methods

**Rule:** Use \`GET\`, \`POST\`, \`PUT\`, \`PATCH\`, or \`DELETE\`.

**Why it bites:** Strict step schemas reject lowercase methods even when an HTTP client would accept them.

**Fix:** Normalize the Tines method before emission.

## Tines Templates

### Do not translate marketplace LOCAL scaffolding

**Rule:** Map Slack, Cases, Detection Engine, VirusTotal, and similar template Actions from the URL plus
\`integrations[].action_inputs\`.

**Fix:** Copy channel, message, title, query, and comment from action input values. Ignore \`options.local\` unless the
Action has no integration binding and the local formulas are the only payload.

### Map endpoint isolate by URL

**Rule:** \`POST /api/endpoint/action/isolate\` is a Kibana API.

**Why it bites:** There is no invented isolate connector type. Rewriting isolate to \`elasticsearch.search\` changes auth,
path, and response shape.

**Fix:** Probe step definitions for a purpose-built action. If none exists, use \`kibana.request\` with uppercase \`POST\`
and the original path. Omit \`connector-id\`.

### Call the signals search route through \`kibana.request\`

**Rule:** Probe for a purpose-built step first. If none exists, call \`POST /api/detection_engine/signals/search\` through
\`kibana.request\`, including a \`/s/{spaceId}\` prefix when the Tines URL has one. Do not invent \`/s/default\`. Do not copy
\`Authorization\` or \`kbn-xsrf\`. Classify that path \`translated\`. Use \`elasticsearch.search\` or \`elasticsearch.request\` on
\`.alerts-security.alerts-<spaceId>\` only when the user explicitly asks for a raw index read, and classify that row
\`translated\`.

**Why it bites:** \`POST /api/detection_engine/signals/search\` checks Kibana Security privileges such as Rules: Read and
applies the space filter. Direct index access checks Elasticsearch index privileges on that hidden index and does not
check Rules: Read. A workflow identity can pass one check and fail the other. A \`*\` suffix also crosses spaces.
Inventing \`/s/default\`, or copying \`Authorization\` or \`kbn-xsrf\`, sends the call to the wrong space or duplicates
connector auth. Signals migration routes (\`/api/detection_engine/signals/migration\`, \`finalize_migration\`,
\`migration_status\`, and the plural \`/migrations\` forms) are deprecated.

**Fix:** Follow [Marketplace HTTP templates](primitive-mapping.md) for the \`kibana.request\` path and for the raw-index
branch. That section covers hits-only \`elasticsearch.search\` versus \`elasticsearch.request\` when the body contains
\`aggs\` or \`runtime_mappings\`, the space id rule, \`.siem-signals-*\`, and deprecated signals migration routes. Use the
raw-index branch only when the user explicitly asks for a raw index read.

### Convert only the close-alert behavior the export actually performs

**Rule:** A \`message_only\` "Close As False Positive" Action is \`data.set\`, not \`kibana.SetAlertsStatus\`.

**Why it bites:** Inventing a Detection Engine status update mutates alerts the Tines story never mutated.

**Fix:** Emit \`data.set\` in the \`else\` branch and record the semantic gap in the fidelity report.

### Omit \`with.connector\` on \`cases.createCase\`

**Rule:** Map Title, Description, Owner, Severity, Tags, and Settings from action inputs. Never copy the Tines Connector
object into \`with.connector\`. Omit \`connector-id\` when that input is \`none\` / \`.none\`. For a real external connector,
set top-level \`connector-id\` as a sibling of \`type\`.

**Why it bites:** Marketplace Create Case inputs store the Cases REST body, including
\`connector: { id: none, name: none, type: .none, fields: null }\`. That object is not a \`cases.createCase\` parameter.
Copying it into \`with\` fails schema validation.

**Fix:**

\`\`\`yaml
# WRONG — copied REST create-case body; connector is not a with field
- name: create_a_case
  type: cases.createCase
  with:
    title: "Alert: {{ event.rule.name }} on {{ foreach.item.host.name }}"
    description: "{{ event.rule.name }}"
    severity: "{{ foreach.item.kibana.alert.severity }}"
    owner: securitySolution
    connector:
      id: none
      name: none
      type: ".none"
      fields: null
    settings:
      syncAlerts: true
    tags: []
\`\`\`

\`\`\`yaml
# CORRECT — typical Security case with no external push
- name: create_a_case
  type: cases.createCase
  with:
    title: "Alert: {{ event.rule.name }} on {{ foreach.item.host.name }}"
    description: "{{ event.rule.name }}"
    severity: "{{ foreach.item.kibana.alert.severity }}"
    owner: securitySolution
    settings:
      syncAlerts: true
    tags: []
\`\`\`

If the Connector input is a real connector id, emit \`connector-id\` at the top level (discover the instance; otherwise
\`REPLACE_ME_*\`), never inside \`with\`.

### Nest \`rule\` inside each \`cases.addAlerts\` item

**Rule:** Emit \`alerts\` as a list of objects. Put \`rule.id\` and \`rule.name\` on each item. Omit REST comment fields
\`owner\` and \`type\`. Use \`case_id\`, not \`case-id\`.

**Why it bites:** Marketplace Comment inputs store the Cases REST body (\`alertId\`, \`index\`, \`type\`, \`rule\`, \`owner\`).
Copying that JSON into \`with\` leaves \`type\`/\`owner\` on the step and often outdents \`rule\`/\`owner\` as siblings of the
list item, which fails schema validation.

**Fix:**

\`\`\`yaml
# WRONG — copied REST comment body; rule/owner are siblings of the list item
- name: add_alert_to_case
  type: cases.addAlerts
  with:
    case-id: "{{ steps.create_a_case.output.case.id }}"
    alerts:
      - alertId: "{{ foreach.item._id }}"
        index: "{{ foreach.item._index }}"
        type: "alert"
      rule:
        id: "{{ event.rule.id }}"
        name: "{{ event.rule.name }}"
      owner: "securitySolution"
\`\`\`

\`\`\`yaml
# CORRECT
- name: add_alert_to_case
  type: cases.addAlerts
  with:
    case_id: "{{ steps.create_a_case.output.case.id }}"
    alerts:
      - alertId: "{{ foreach.item._id }}"
        index: "{{ foreach.item._index }}"
        rule:
          id: "{{ event.rule.id }}"
          name: "{{ event.rule.name }}"
\`\`\`

Keep \`output.case.id\` as the case id source.

### Do not fetch trigger data that is already on \`event.*\`

**Rule:** Omit a read-only \`kibana.request\`, \`elasticsearch.*\`, or \`http\` step when every field later steps consume from
it is already on the selected trigger's event schema inventory.

**Why it bites:** A Tines HTTP Action often exists because the webhook body did not expose structured rule fields. The
alert trigger already carries \`event.rule.name\`. Fetching \`GET /api/alerting/rule/{{ event.rule.id }}\` only to read
\`name\` adds a step and a failure point.

**Fix:** Record every \`event.*\` field name and type after trigger selection. If the inventory covers the consumed
fields, reference \`event.*\` and classify the Tines Action as \`translated\` with reason "eliminated; fields present on
\`event.*\`". Apply the same omission to a \`JSON_PARSE\` that only unpacks a webhook body the trigger already exposes. Keep
the fetch when any consumed field is absent, such as a rule schedule, actions, or params. On the alert trigger,
\`event.rule\` is \`id\`, \`name\`, \`tags\`, \`consumer\`, \`producer\`, and \`ruleTypeId\`. Leave \`rule.url\` and
\`alert.action_group_name\` as degradations. Do not add a rule-details fetch to discover fields the event schema does not
list.

\`\`\`yaml
# WRONG — name is already on the alert trigger
- name: get_alerting_rule_details
  type: kibana.request
  with:
    method: GET
    path: "/api/alerting/rule/{{ event.rule.id }}"
\`\`\`

Reference \`{{ event.rule.name }}\` from the downstream step. Do not emit the request above when name is the consumed
field.

## Final Checklist

- [ ] Workflow includes \`enabled: false\`.
- [ ] Webhook trigger selection was checked against target definitions and source-field evidence.
- [ ] Every read step consumes at least one field absent from the event schema inventory; otherwise the step is omitted.
- [ ] Disabled Tines Actions are absent and reported.
- [ ] No joined side-effecting Action is duplicated.
- [ ] Every explode is a \`foreach\` over that array, with per-alert fields read from \`foreach.item\`. The fidelity report
      cites both a non-array \`event.*\` field and no per-item side effect when a loop is dropped. Per-alert steps do not
      read \`event.alerts[0]\`.
- [ ] A connector type with exactly one instance uses that id.
- [ ] A returned primitive keeps its type.
- [ ] No Tines credential value appears in YAML or reports.
- [ ] Fidelity counts match the per-construct details.
- [ ] Marketplace Slack/Cases/VirusTotal Actions used action inputs, not \`options.local\` formulas.
- [ ] \`cases.createCase\` has no \`with.connector\`; use top-level \`connector-id\` only for a real external connector.
- [ ] \`cases.addAlerts\` nests \`rule\` in each \`alerts[]\` item, omits \`owner\`/\`type\`, and reads the case id from
      \`output.case.id\`.
- [ ] A \`message_only\` close-alert Action is \`data.set\`, not a Detection Engine status update.
- [ ] Detection-alert search uses \`kibana.request\` with uppercase \`POST\` on the original
      \`/api/detection_engine/signals/search\` path (keep \`/s/{spaceId}\` only when the Tines URL has it; do not invent
      \`/s/default\`), with no \`connector-id\`, and classification \`translated\`. A raw index read of
      \`.alerts-security.alerts-<spaceId>\` is only for an explicit request and is \`translated\`. Isolate uses a discovered
      action or \`kibana.request\`. Signals migration routes are not emitted.
- [ ] \`NO_MATCH\` / \`link_type: secondary\` Conditions have an \`else\` branch; implicit drops do not.`;
