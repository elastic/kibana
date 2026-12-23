# Alerting v2 — Error contract

> This document covers `ALERTING_ERROR_CODES` — the codes that travel out
> over HTTP. `error_codes.ts` hosts a second catalog, `ALERTING_LOG_CODES`,
> which is never serialized into a response; those codes are attached to
> `logger.warn(...)` / `logger.error(...)` and are documented in
> [`../services/logger_service/README.md`](../services/logger_service/README.md).

All HTTP routes emit error responses that conform to the shared
`errorResponseSchema` (defined in
[`@kbn/alerting-v2-schemas`](../../../../../packages/shared/response-ops/alerting-v2-schemas/src/error_response_schema.ts)):

```jsonc
{
  "code": "RULE_NOT_FOUND",
  "error": "Not Found",
  "message": "Rule with id=foo …",
  "details": { "rule_id": "foo" }
}
```

This shape is centralized in `BaseAlertingRoute.onError`. Clients should branch
on `code`. The `message` field is intentionally NOT part of the API contract. Do not parse it. It is subject to change.

## Quick rules

- Branch on `code`, not on `message`.
- Treat `message` as human-facing text only.
- Treat `details` as structured context whose keys depend on `code`. The
  identifier keys are stable; the request-validation `errors` tree is not. See
  [`details` stability](#details-stability).
- Prefer a domain-specific code from `ALERTING_ERROR_CODES` over a generic
  fallback.

## `details` stability

`details` is a per-`code` bag, not one fixed shape. Two rules fix what a client
may rely on:

- **Identifier keys are permanent public identifiers.** `rule_id`,
  `action_policy_id`, `insight_id`, `event_id`, `series_id`, `alert_id`,
  `group_hash`, and the context keys in the catalog tables below are stable: a
  client may read and branch on them. In particular `group_hash` — present on
  every alert-verb `409` (`ALERT_NOT_LATEST`, `INVALID_ALERT_STATE_TRANSITION`,
  `ALERT_ACTION_NO_OP`), single and per item — is a permanent identifier. It is
  the same `group_hash` that is public grammar in the action-policy matcher, and
  the series-identity design holds it immutable; it will not be dropped or
  renamed. A `series_id` may be added alongside it later, additively.
- **The request-validation `errors` tree is not a contract.** A `400` from
  schema validation carries `details.source` (`params`, `query`, or `body`) —
  the one guaranteed key, naming which part of the request failed — and a
  sibling `details.errors`. `details.errors` is produced by the validation
  library (`treeifyError`) and its internal shape (`errors`, `properties`, …) is
  owned by that library, not by this API: a dependency upgrade can change it. Do
  not branch on `details.errors`; use `code`, `source`, and the human-readable
  `message` instead.

## How error codes are produced

1. The domain layer (`clients`, `services`, `utils`) throws
   `Boom.<status>(message, { code, details })`.
2. `BaseAlertingRoute.onError` reads `boom.data.code` and
   `boom.data.details`.
3. If no domain code is attached, `BaseAlertingRoute.onError` falls back to
   `deriveErrorCodeFromStatus(statusCode)`.
4. The route emits the normalized `{ code, error, message, details? }` body via
   `response.customError(...)`.

Two helper sources of codes:

- `server/lib/errors/error_codes.ts` — `ALERTING_ERROR_CODES`: the
  authoritative catalog of domain-specific codes.
- `server/lib/errors/derive_error_code.ts` — `deriveErrorCodeFromStatus(statusCode)`:
  the floor mapping from HTTP status to a generic code (`NOT_FOUND`,
  `CONFLICT`, …). Used only when a domain code is not attached.

## Domain catalog

Code source of truth: `server/lib/errors/error_codes.ts`. Adding a new code is
backwards compatible. Renaming or removing a code is a breaking change.

### Rules (`server/lib/rules_client/`)

| Code                                | Status | When                                                                                                                                | `details`                                  |
| ----------------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `RULE_NOT_FOUND`                    | 404 / 200 (per-item) | `getRule` / `updateRule` / `deleteRule` cannot find a rule by id; `_bulk_get` reports it per item in `errors[]`                      | `{ rule_id }`                              |
| `RULE_ALREADY_EXISTS`               | 409 / 200 (per-item) | `createRule` collides with an existing id; bulk create reports it per item                                                          | `{ rule_id }` (single create)              |
| `RULE_VERSION_CONFLICT`             | 409    | An update / delete races another writer (`if_seq_no` mismatch)                                                                      | `{ rule_id }`                              |
| `INVALID_RULE_DATA`                 | 400    | The submitted body fails the domain-level schema check. In-process callers only (HTTP callers are rejected at the route)                                                                              | `{ context, errors }` (tree-shaped errors) |
| `INVALID_ARTIFACT_DATA`             | 400    | A registered artifact's `data` failed its type-specific schema                                                                      | `{ artifact_id, artifact_type, errors? }` |
| `INVALID_STATE_TRANSITION`          | 400    | `state_transition` is incompatible with the rule's `kind`                                                                           | `{ rule_id, kind, transition }`            |
| `INVALID_SIGNAL_RULE`               | 400    | An update would leave a signal rule in an invalid shape                                                                             | `{ rule_id, rule_kind }`                   |
| `INVALID_RULE_QUERY_CONFIG`         | 400    | An update would leave `recovery` unusable against the merged `query` (a `condition` strategy without `query.breach`, or a segment that does not compose onto `query.base`) | `{ rule_id }`                              |
| `INVALID_STATE_TRANSITION_CONFIG`   | 400    | A recovery delay (`state_transition.recovering`) is set while `recovery.strategy` is `manual`, where it is inert                    | `{ rule_id }`                              |
| `BUILDER_TYPE_UNKNOWN`              | 400 / 200 (per-item) | A create, update, upsert or restore carries a `metadata.builder.type` that no plugin registered; an update checks only the type the request sends, a restore the one held in the snapshot; bulk create reports it per item | `{ builder_type }`                         |
| `BUILDER_TYPE_NOT_CLEARED`          | 400    | An update changes `query` on a builder rule while omitting `metadata.builder`; send `metadata.builder: null` to move the rule to ES\|QL mode, or `metadata.builder: { type }` to keep it in builder mode | _(none)_                                   |
| `INVALID_REASON_TEMPLATE`           | 400 / 200 (per-item) | A create, update, upsert or restore carries a `reason.template` that is not a valid template; an update checks it only when the request sends `reason`; bulk create reports it per item | `{ field: 'reason.template' }`             |
| `BULK_QUERY_MATCH_LIMIT_EXCEEDED`   | 400    | By-query bulk operation with `force: true` matched more resources than the per-request cap; rejected before any resource is mutated | `{ match_count, limit }`                   |
| `IMMUTABLE_FIELDS_CHANGED`          | 409    | PUT (upsert) request changes a field flagged as immutable                                                                           | `{ fields }`                               |
| `INVALID_FILTER_SYNTAX`             | 400    | The `filter` is not valid KQL                                                                                                       | —                                          |
| `INVALID_FILTER_FIELD`              | 400    | The `filter` references a field that is not in the allow-list                                                                       | `{ field, allowed_fields }`                |
| `UNSUPPORTED_FILTER_FUNCTION`       | 400    | The `filter` uses a KQL function we do not translate yet                                                                            | `{ function }`                             |
| `SCHEDULE_INTERVAL_TOO_SHORT`       | 400    | `schedule.every` is below `xpack.alerting_v2.rules.minimumScheduleInterval`                                                         | `{ interval, minimum_schedule_interval }`  |
| `MAX_SCHEDULES_PER_MINUTE_EXCEEDED` | 400    | Scheduling the rule (or the enabled subset of a bulk create) would exceed `xpack.alerting_v2.rules.maxScheduledPerMinute`           | `{ interval?, max_scheduled_per_minute }`  |
| `RULE_DISABLED`                     | 400    | `runRuleNow` was called for a disabled rule (it has no executor task to run)                                                        | `{ rule_id }`                              |
| `RULE_ALREADY_RUNNING`              | 409    | `runRuleNow` targeted a rule whose executor task is already running                                                                 | `{ rule_id }`                              |
| `RULE_RUN_CONFLICT`                 | 409    | `runRuleNow` raced another writer updating the executor task; retry                                                                 | `{ rule_id }`                              |
| `RULE_RUN_ERROR`                    | 500    | `runRuleNow` failed for an unexpected reason (e.g. executor task missing)                                                           | `{ rule_id }`                              |
| `RULE_CHANGE_NOT_FOUND`             | 404    | `getRuleChange` cannot find a rule change-history event with the given id                                                           | `{ event_id }`                             |
| `RULE_CHANGE_HISTORY_UNAVAILABLE`   | 503    | The change-history data stream is not initialized (or change history is disabled)                                                   | _(none)_                                   |

### Action policies (`server/lib/action_policy_client/`)

| Code                             | Status               | When                                                                                                                                                                                                                                                                    | `details`                              |
| -------------------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `ACTION_POLICY_NOT_FOUND`        | 404                  | `get` / `update` / `delete` cannot find an action policy by id                                                                                                                                                                                                          | `{ action_policy_id }`                 |
| `ACTION_POLICY_ALREADY_EXISTS`   | 409                  | `createActionPolicy` collides with an existing id                                                                                                                                                                                                                       | `{ action_policy_id }`                 |
| `ACTION_POLICY_VERSION_CONFLICT` | 409                  | An update / delete races another writer                                                                                                                                                                                                                                 | `{ action_policy_id }`                 |
| `INVALID_ACTION_POLICY_DATA`     | 400                  | The submitted body fails the domain-level schema check. In-process callers only (HTTP callers are rejected at the route)                                                                                                                                                                                                                  | `{ context, errors }`                  |
| `INVALID_DATE_STRING`            | 400                  | A user-supplied date (e.g. `snoozed_until`) fails ISO-8601 parsing                                                                                                                                                                                                      | `{ value }`                            |
| `API_KEY_INVALIDATION_FAILED`    | 500 / 200 (per-item) | Delete-only. The policy's API key could not be queued for invalidation, so the policy was deliberately left in place — deleting it would strand a valid key with nothing referencing it. Safe to retry. The single delete returns 500; bulk delete reports it per item. | `{ action_policy_id }` (single delete) |
| `ACTION_POLICY_LICENSE_NOT_SUPPORTED` | 403             | Create / update / upsert / enable / bulk enable is rejected because the current license is not an active Enterprise license (action policies dispatch to Workflows). Checked before any side effect. Get / list / disable / snooze / delete and API-key rotation (`_update_api_key` / `_bulk_update_api_key`) stay available so existing policies can be maintained — rotating or invalidating a credential is security hygiene a lapsed license must not block, so rotation is deliberately outside the gate and declares no 403. | `{ required_license, current_license, license_status }` |
| `ACTION_POLICY_CLOUD_API_KEY_NOT_SUPPORTED` | 400 | Create / update / upsert / API key rotation is rejected because the request is authenticated with a user-created Cloud API key (a raw `essu_` credential), which has no key id and cannot be stored or used by the dispatcher. `bulk_update_api_key` reports it per item. | — |
| `ACTION_POLICY_TEST_INVALID_DESTINATIONS` | 400 | Send test notification (`_test`) names workflows that are not destinations of the policy. Checked before any workflow runs. | `{ action_policy_id, destination_ids }` |

### External sources (`server/lib/external_source_client/`)

| Code                             | Status | When                                                                                                                     | `details`               |
| -------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| `EXTERNAL_SOURCE_NOT_FOUND`        | 404    | `getExternalSource` / `updateExternalSource` / `deleteExternalSource` cannot find an external source by id                       | `{ external_source_id }`  |
| `EXTERNAL_SOURCE_ALREADY_EXISTS`   | 409    | `createExternalSource` collides with an existing id                                                                        | `{ external_source_id }`  |
| `EXTERNAL_SOURCE_VERSION_CONFLICT` | 409    | An update races another writer                                                                                           | `{ external_source_id }`  |
| `INVALID_EXTERNAL_SOURCE_DATA`     | 400    | The submitted body fails the domain-level schema check. In-process callers only (HTTP callers are rejected at the route) | `{ context, errors }`   |
| `EXTERNAL_SOURCE_TYPE_UNAVAILABLE` | 403    | `createExternalSource`, or an `upsertExternalSource` that creates, names a type that is not available on this cluster (same availability as `GET /internal/alerting/v2/external_sources/_types`). Checked before any side effect; an `ActionTypeDisabledError` from the connector create maps to the same error. Get / find / update / delete of existing sources of that type are not affected. | `{ type, connector_type_id, inbound_events_enabled, minimum_license_required?, checks }` |

### Alert actions (`server/lib/alert_actions_client/`)

| Code                               | Status               | When                                                                                                                                                                                                                                                     | `details`                                                 |
| ---------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `INVALID_SERIES_ID`                | 400                  | The supplied `series_id` is not a well-formed series identifier (not base64url, unsupported version, unparseable payload). Rejected before any lookup.                                                                                                   | `{ series_id }`                                           |
| `ALERT_EVENT_NOT_FOUND`            | 404                  | No alert event matches the supplied `series_id` in the request's space (an id minted for another space matches nothing). Single-action route.                                                                                                            | `{ series_id }`                                           |
| `ALERT_GROUP_NOT_FOUND`            | 200 (per-item)       | Bulk-only. No alert event matches an item's `series_id` in the request's space. Reported per item in the `errors[]` array; the request still succeeds for the rest of the batch.                                                                         | `{ series_id }`                                           |
| `ALERT_NOT_FOUND`                  | 200 (per-item)       | Bulk-only. The item's `group_hash` resolved, but its `alert_id` did not match the group's latest alert (superseded). Reported per item in the `errors[]` array.                                                                                          | `{ group_hash, alert_id }`                                |
| `ALERT_NOT_LATEST`                 | 409 / 200 (per-item) | The alert exists but has been superseded by a newer alert of its series. Only the lifecycle actions (`activate` / `deactivate`) require the latest alert. Single route returns 409; bulk reports it per item.                                             | `{ alert_id, group_hash }`                                |
| `INVALID_ALERT_STATE_TRANSITION`   | 409 / 200 (per-item) | The requested action is a no-op against the current two-state machine it drives: `activate` of an already-`active` alert, `deactivate` of an already-`inactive` one, `ack` of an already-acknowledged alert, `unack` of one that is not acknowledged, or `unsnooze` of a series with no snooze in effect (never snoozed, already unsnoozed, or expired). Every other transition is allowed. A rejected action writes no audit document and emits no domain event. Single route returns 409; bulk reports it per item. | `{ group_hash, alert_id?, action_type, alert_status? }` (no `alert_id` for series actions) |
| `ALERT_ACTION_NO_OP`               | 409 / 200 (per-item) | The requested action would write the value the alert already carries: `assign` to the current assignee (including unassigning an unassigned alert), `tag` with the current set (compared order-insensitively), or `snooze` with the expiry of the snooze already in effect (both indefinite, or the same instant). Not a state transition — an identical write — so it gets its own code. A rejected action writes no audit document and emits no domain event. Single route returns 409; bulk reports it per item. | `{ group_hash, alert_id?, action_type }` (no `alert_id` for series actions) |

### Rule doctor insights (`server/lib/rule_doctor_insights_client/`)

| Code                | Status | When                                                              | `details`        |
| ------------------- | ------ | ----------------------------------------------------------------- | ---------------- |
| `INSIGHT_NOT_FOUND` | 404    | `getInsight` / `updateInsightStatus` cannot find an insight by id | `{ insight_id }` |

### Engine state (`server/routes/base_alerting_route.ts`)

| Code                | Status | When                                                                                                                                                     | `details` |
| ------------------- | ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `ALERTING_DISABLED` | 503    | `BaseAlertingRoute.handle` short-circuits when `alerting:v2:enabled` is off so every route refuses requests until the operator turns the engine back on. | _(none)_  |
| `ALERTING_NOT_READY` | 503   | An Elasticsearch resource the request writes to (the `.rule-events` or `.alert-actions` data stream) is not initialized yet, typically while Kibana is starting. Raised by the alert action and alert event clients without waiting for initialization. A resource that failed to initialize answers with its error instead. Safe to retry. | _(none)_  |

### Generic fallback codes

| Code                    | Status | When                                                                                 |
| ----------------------- | ------ | ------------------------------------------------------------------------------------ |
| `INTERNAL_SERVER_ERROR` | 5xx    | Catch-all when the handler boomifies an unexpected error and no domain code applies. |

## Common error responses (every route)

`BaseAlertingRoute` declares a `commonResponses` block that `static get
validate()` merges into each subclass's `schemas.response`. Every route therefore documents these four OAS responses without restating them:

| HTTP status | When                                                                                                |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `401`       | The request was not authenticated.                                                                  |
| `403`       | The caller lacks the route's `requiredPrivileges`. License-gated action policy routes override the description and add an `ACTION_POLICY_LICENSE_NOT_SUPPORTED` example. |
| `500`       | Any uncaught throw boomifies to 500.                                                                |
| `503`       | Alerting is administratively disabled via the `alerting:v2:enabled` advanced setting (kill switch). |

Important distinction:

- These are OpenAPI response declarations shared by every route.
- They do not replace domain-specific `code` values attached at throw sites.
- Subclass-declared statuses take precedence. A route can override, for example,
  `500` with a more specific description in its own `static schemas.response`.
- Route-specific statuses (`400`, `404`, `409`, ...) still belong on each
  subclass.

## HTTP status code → code fallbacks

`deriveErrorCodeFromStatus(statusCode)` is the floor. Used only when no domain code
is attached to `boom.data`. Prefer domain codes whenever possible.

| HTTP status | Fallback `code`         |
| ----------- | ----------------------- |
| 400         | `BAD_REQUEST`           |
| 401         | `UNAUTHORIZED`          |
| 403         | `FORBIDDEN`             |
| 404         | `NOT_FOUND`             |
| 409         | `CONFLICT`              |
| 422         | `UNPROCESSABLE_ENTITY`  |
| 429         | `TOO_MANY_REQUESTS`     |
| 500         | `INTERNAL_SERVER_ERROR` |
| 502         | `BAD_GATEWAY`           |
| 503         | `SERVICE_UNAVAILABLE`   |
| 504         | `GATEWAY_TIMEOUT`       |
| other 4xx   | `BAD_REQUEST`           |
| other       | `INTERNAL_SERVER_ERROR` |

## Where a bad request body is rejected

Routes validate the body against the same schema the domain client re-parses, so
an HTTP caller is always rejected at the route and sees `BAD_REQUEST` with
`details: { source, errors }`. The domain codes below guard the clients when they
are called in-process (`getRulesClientWithRequest`, the agent-builder tools),
where no route validation has run:

| Code                         | Reached by                      |
| ---------------------------- | ------------------------------- |
| `BAD_REQUEST`                | Every HTTP caller               |
| `INVALID_RULE_DATA`          | In-process `RulesClient` callers |
| `INVALID_ACTION_POLICY_DATA` | In-process `ActionPolicyClient` callers |
| `INVALID_EXTERNAL_SOURCE_DATA` | In-process `ExternalSourceClient` callers |

All four carry the same treeified `details.errors`. Only `details.source` is a
stable key; the `details.errors` tree is library-owned and must not be branched
on (see [`details` stability](#details-stability)).

## How to throw a domain error

Use `Boom.<status>(message, data)` and attach the catalog code at the throw
site:

```ts
import Boom from '@hapi/boom';
import { ALERTING_ERROR_CODES } from '../errors/error_codes';

throw Boom.notFound(`Rule with id=${id} not found`, {
  code: ALERTING_ERROR_CODES.RULE_NOT_FOUND,
  details: { rule_id: id },
});
```

`BaseAlertingRoute` picks up `boom.data.code` and `boom.data.details` and emits
the standard body. No additional route-layer mapping is needed.

## How to add a new code

1. Add a new entry to `ALERTING_ERROR_CODES` in `error_codes.ts`. Use
   `UPPER_SNAKE_CASE`. Add a one-line JSDoc explaining when it fires.
2. Use it via `Boom.<status>(msg, { code, details })` at the throw site.
3. Add a unit test that asserts the boomified error carries the expected
   `code` and `details` (see `rules_client.test.ts` and
   `action_policy_client.test.ts`, in the `error codes and details` blocks).
4. Update the matching table in this README.

## How to declare a route response

Routes declare their request/response schemas on `static schemas = {...}` and
`BaseAlertingRoute` wraps them with `buildRouteValidationWithZod` via the
inherited `static get validate()` getter:

```ts
import { errorResponseSchema, ruleResponseSchema } from '@kbn/alerting-v2-schemas';

static schemas = {
  request: {
    body: createRuleDataSchema,
  },
  response: {
    201: {
      body: () => ruleResponseSchema,
      description: 'Indicates a successful call.',
    },
    400: {
      body: () => errorResponseSchema,
      description: 'Indicates an invalid schema or parameters.',
    },
  },
};
```

Every documented error status (`400`, `404`, `409`, ...) should reference
`errorResponseSchema` so the generated OAS captures the `{ code, error,
message, details? }` contract.
