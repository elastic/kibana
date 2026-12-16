# Kibana Alerting v2

Alerting v2 is an ES|QL-first, append-only alerting plugin. It owns the rule model, rule execution runtime, alert lifecycle tracking, notification policies, alert actions, and the management UI used to work with all of them.

## Start here

If you want the system architecture, read [`server/README.md`](server/README.md) first. That document is the main map for how the plugin fits together.

If you want implementation detail for one subsystem, continue with:

| Area                                | Document                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| High-level plugin architecture      | [`server/README.md`](server/README.md)                                                         |
| Rule execution pipeline             | [`server/lib/rule_executor/README.md`](server/lib/rule_executor/README.md)                     |
| Alert lifecycle / episodes          | [`server/lib/director/README.md`](server/lib/director/README.md)                               |
| Notification dispatch pipeline      | [`server/lib/dispatcher/README.md`](server/lib/dispatcher/README.md)                           |
| Elasticsearch resources and schemas | [`server/resources/README.md`](server/resources/README.md)                                     |
| Logging rules and `LoggerService`   | [`server/lib/services/logger_service/README.md`](server/lib/services/logger_service/README.md) |

## Repository guide

| Path                        | Purpose                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------ |
| `public/`                   | Management UI for rules, alerts/episodes, and notification policies.                 |
| `server/routes/`            | HTTP APIs for rules, alert actions, notification policies, and suggestions.          |
| `server/saved_objects/`     | Persisted models and mappings for rules and notification policies.                   |
| `server/lib/rule_executor/` | Per-rule Task Manager execution pipeline.                                            |
| `server/lib/director/`      | Episode state engine for alert rules.                                                |
| `server/lib/dispatcher/`    | Asynchronous notification matching, throttling, and delivery.                        |
| `server/resources/`         | Data streams and ESQL views (`.rule-events`, `.alert-actions`, alert episode views). |
| `server/setup/`             | Dependency injection, task registration, routes, and plugin startup wiring.          |

## Quick mental model

- A **rule** defines what to evaluate and how often to evaluate it.
- The **rule executor** runs that rule and writes append-only **rule events** into `.rule-events`.
- For alert rules, the **director** enriches those events with **episode** lifecycle fields.
- The **dispatcher** later reads alert episodes plus `.alert-actions`, evaluates notification policies, dispatches eligible work, and writes outcome/action history back to `.alert-actions`.
- The **public UI** and **HTTP routes** manage rules, notification policies, and user/system alert actions on top of those underlying resources.

## Create a rule from another app

Use `alertingVTwo.CreateRuleOptionsFlyout` from the public start contract. To open the
ES|QL editor directly, pass `initialRule` with `CreateRuleData` fields except `id`, `enabled`
and `metadata.builder`. For a query from Discover, use `initialQuery` and the optional live
query callbacks instead to keep the picker.

The form uses `schedule.every` when `schedule.lookback` is omitted. It preserves grouping,
including no grouping, until the user applies a different query.

Use `onCreated(rule)` to refresh the host after a successful save and `onClose` to dismiss
the flyout. Cancelling calls only `onClose`. Failed saves leave the form open for retry.

## If you are changing...

- Rule evaluation behavior: start in [`server/lib/rule_executor/README.md`](server/lib/rule_executor/README.md)
- Alert lifecycle semantics: start in [`server/lib/director/README.md`](server/lib/director/README.md)
- Notification matching, grouping, throttling, or delivery: start in [`server/lib/dispatcher/README.md`](server/lib/dispatcher/README.md)
- Document shape or ES|QL views: start in [`server/resources/README.md`](server/resources/README.md)
- API shape or saved object contracts: inspect `server/routes/` and `server/saved_objects/` together with the relevant subsystem docs
- Anything that adds or changes a log line: follow the rules in [`server/lib/services/logger_service/README.md`](server/lib/services/logger_service/README.md)
- Workflow triggers (workflows_extensions registration + runtime emission): see the public and server READMEs
  - [`public/lib/workflow_extensions/README.md`](public/lib/workflow_extensions/README.md)
  - [`server/lib/services/workflow_service/README.md`](server/lib/services/workflow_service/README.md)
