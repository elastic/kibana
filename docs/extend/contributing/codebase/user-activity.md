---
navigation_title: "User activity"
description: "Choose which user actions to record in Kibana, name events, and write messages that match their outcomes."
---

# Record user activity

Would someone reading their activity log recognize the event as something they chose to do? Record the decision, not every operation it triggered.

## Record an action from a server plugin

Both `setup` and `start` expose `core.userActivity.trackUserAction`. Use an ID from the [action registry](https://github.com/elastic/kibana/blob/main/src/core/packages/user-activity/server/src/user_activity_actions.ts). If no ID fits, [register a new action](https://github.com/elastic/kibana/blob/main/src/core/packages/user-activity/server/README.md#changing-the-action-registry).

For example, after a user manually refreshes a dashboard:

```ts
core.userActivity.trackUserAction({
  message: 'User refreshed dashboard "Web traffic" (id: dash-123).',
  event: { action: 'dashboard_refresh', type: ['access'], outcome: 'success' },
  object: { id: 'dash-123', name: 'Web traffic', type: 'dashboard', tags: ['production'] },
  kibana: {
    dashboard: {
      panel_count: 12,
      refresh_interval: 60000,
    },
  },
});
```

For failures, set `event.outcome` to `failure` and supply ECS `error` fields. If you omit `event.outcome`, it defaults to `unknown`.

## What to record

### Record deliberate actions

| Category | Examples |
| --- | --- |
| Intentional create / update / delete actions | Creating a rule, deleting a dashboard, editing a connector |
| State-changing configuration | Updating alert severity, changing case status |
| Lifecycle transitions | Escalating a case, closing an alert, snoozing a rule |
| High-intent navigation | Refreshing a dashboard, launching the anomaly explorer |
| AI and assistant interactions | Submitting a prompt, adding a knowledge base entry |
| Bulk operations | Bulk-deleting alerts, bulk-enabling rules |
| Integration triggers | Pushing a case to Jira, running a connector action |

### Leave out background work and passive activity

| Anti-pattern | Reason |
| --- | --- |
| Passive page views | No actionable signal; use product analytics for funnel analysis |
| Polling and auto-refresh | System-initiated, not user-initiated |
| Internal framework operations | Not meaningful to a human reading the log |
| Autosave / draft state saves | Not a user decision |
| Read-only list fetches on page load | No user intent |
| Redundant sub-events | If the parent event covers the action, don't also emit the child |
| System-generated actions | `rule_auto_recovered`, `session_expired` |

For example, if a user deletes 14 alerts at once, record one bulk action, not 14 individual deletions.

## Name an action

Set `event.action` to a key, not a sentence. Use `{context}_{noun}_{verb}` in lowercase snake case, without hyphens. Existing IDs such as `log_in_user` and `log_out_user` are exceptions, not templates for new IDs.

| Part | Role | Constraints |
| --- | --- | --- |
| **context** | Kibana feature area | Canonical plugin name, no invented abbreviations |
| **noun** | The object type acted on | Singular, lowercase, matches the product name for the entity |
| **verb** | The action the user took | Choose an [approved verb](#approved-verbs) |

For bulk variants, append `_bulk` to the noun: `cases_comment_bulk_delete`.

The following examples illustrate the naming pattern. Check the registry before using an ID.

| Event name | Context | Noun | Verb |
| --- | --- | --- | --- |
| `alerting_rule_create` | `alerting` | `rule` | `create` |
| `cases_comment_delete` | `cases` | `comment` | `delete` |
| `security_rule_enable` | `security` | `rule` | `enable` |
| `cases_case_push` | `cases` | `case` | `push` |
| `ai_assistant_prompt_submit` | `ai_assistant` | `prompt` | `submit` |
| `fleet_integration_install` | `fleet` | `integration` | `install` |

## Approved verbs

Use only verbs from this list. If a new verb is genuinely needed, propose it with the Kibana Core team.

| Verb | When to use | Do not use instead |
| --- | --- | --- |
| `create` | User creates a new persisted object | `add`, `new`, `make` |
| `update` | User modifies an existing object | `edit`, `change`, `modify`, `save` |
| `delete` | User permanently removes an object | `remove`, `destroy` |
| `view` | High-intent governed read (use sparingly) | `open`, `read`, `access` |
| `refresh` | High-intent governed refresh (use sparingly) | `load`, `reload`, `reopen` |
| `enable` | User activates an inactive object | `activate`, `turn_on` |
| `disable` | User deactivates an active object | `deactivate`, `turn_off` |
| `stop` | User stops a running process | `pause`, `halt` |
| `open` | User transitions a workflow object to active | `reopen`, `resume` |
| `close` | User closes or resolves a workflow object | `resolve`, `finish` |
| `assign` | User assigns an object to a person | `link_user`, `add_assignee` |
| `unassign` | User removes an assignment | `remove_assignee` |
| `push` | User sends an object to an external system | `export_to`, `sync`, `send` |
| `export` | User exports data to a file or download | `download`, `extract` |
| `import` | User imports data from a file | `upload` |
| `install` | User installs a package or integration | `add_integration`, `deploy` |
| `uninstall` | User removes a package or integration | `remove_integration` |
| `mute` | User silences notifications | `silence`, `suppress` |
| `unmute` | User re-enables notifications | `unsuppress` |
| `snooze` | User suppresses for a time window | `pause_notifications`, `defer` |
| `unsnooze` | User cancels a snooze early | |
| `acknowledge` | User acknowledges an alert or workflow item | `confirm`, `accept` |
| `escalate` | User escalates severity or routing | `promote`, `raise` |
| `tag` | User applies a tag | `add_tag`, `label` |
| `untag` | User removes a tag | `remove_tag` |
| `share` | User shares an object to a space | `add_to_space`, `publish` |
| `unshare` | User removes sharing | `remove_from_space` |
| `clone` | User duplicates an object | `copy`, `duplicate` |
| `submit` | User submits a prompt or form for processing | `send`, `run` (for AI prompts) |
| `run` | User manually triggers an on-demand execution | `execute`, `fire` |
| `schedule` | User schedules a future or recurring action | `automate` |
| `log_in` | User logs in | `authenticate`, `logged in` |
| `log_out` | User logs out | `unauthenticate`, `logged out` |

## Write a message

Write `message` in the third person, with “User” as the subject. Use active voice, sentence case, and a final period. Use the product term (“detection rule”), not an internal type key (`siem.queryRule`). Follow the [logging guidelines](logging.md) for sensitive data.

Include the quoted object name and ID only when available and safe to log. For bulk actions, give the count instead: `User deleted 14 alerts.` For transfers, name the target system.

Keep the same action ID across outcomes. Use the present progressive for an operation still in progress (`unknown`) and the simple past for `success` or `failure`. On failure, give a short reason and supply structured `error` fields. Capitalize a standalone reason and omit the final period, for example `Not authorized to delete this object`.

For UI outcome labels, use title case, for example `Rule Created` or `Case Escalated`.

## Examples by feature

These examples illustrate message wording and outcomes, not registered action IDs.

### Alerting

| Event action | Outcome | `message` |
| --- | --- | --- |
| `alerting_rule_create` | `unknown` | `User is creating a rule.` |
| `alerting_rule_create` | `success` | `User created rule "High CPU Alert" (id: 1a2b3c).` |
| `alerting_rule_create` | `failure` | `User failed to create a rule. Reason: Not authorized.` |
| `alerting_rule_snooze` | `unknown` | `User is snoozing rule "High CPU Alert" (id: 1a2b3c) for 8 hours.` |
| `alerting_rule_run` | `success` | `User ran rule "High CPU Alert" (id: 1a2b3c) on demand.` |

### Cases

| Event action | Outcome | `message` |
| --- | --- | --- |
| `cases_case_create` | `success` | `User created case "Login Failure Spike" (id: case-001).` |
| `cases_status_update` | `success` | `User updated status of case "Login Failure Spike" (id: case-001) to "in-progress".` |
| `cases_case_push` | `unknown` | `User is pushing case "Login Failure Spike" (id: case-001) to ServiceNow.` |
| `cases_case_close` | `success` | `User closed case "Login Failure Spike" (id: case-001).` |

### Security and detection

| Event action | Outcome | `message` |
| --- | --- | --- |
| `security_rule_create` | `success` | `User created detection rule "Potential Credential Dumping" (id: rule-sec-001).` |
| `security_rule_enable` | `unknown` | `User is enabling detection rule "Potential Credential Dumping" (id: rule-sec-001).` |
| `security_alert_acknowledge` | `success` | `User acknowledged alert (id: alert-sec-999) for rule "Potential Credential Dumping".` |

## Before you ship

- [ ] The action is user-initiated, not system-triggered or auto-fired
- [ ] The action changes state or represents a high-intent interaction, not a passive read
- [ ] Event name follows `{context}_{noun}_{verb}` in snake\_case
- [ ] Verb is from the approved list
- [ ] Context matches the canonical Kibana plugin name
- [ ] `message` uses correct tense relative to `event.outcome`
- [ ] `message` includes the quoted object name and ID only when available and safe to log
- [ ] `message` uses "User" as the subject in active voice
- [ ] No duplicate sub-event is emitted for the same user action
- [ ] Bulk operations, append `_bulk` to the noun
