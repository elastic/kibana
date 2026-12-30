/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { defineSkillType } from '@kbn/agent-builder-server/skills/type_definition';
import type { AvailabilityConfig } from '@kbn/agent-builder-server/availability';
import {
  ACTION_POLICY_AUTHORING_SKILL_ID,
  ALERTING_TOOL_IDS,
  ALERTING_V2_ENABLED_SETTING_ID,
  RULE_AUTHORING_SKILL_ID,
} from '@kbn/alerting-v2-constants';
import type { AttachRuleToolDeps } from '../tools/attach_rule';
import { attachRuleTool } from '../tools/attach_rule';
import type { LinkRuleAndActionPolicyToolDeps } from '../tools/link_rule_and_action_policy';
import { linkRuleAndActionPolicyTool } from '../tools/link_rule_and_action_policy';
import type { ManageRuleToolDeps } from '../tools/manage_rule';
import { manageRuleTool } from '../tools/manage_rule';
import { generateRuleDiscoveryGuidance } from './rule_discovery_guidance';
import {
  generateRuleOperationsDoc,
  generateRuleKindDoc,
  generateAlertLifecycleDoc,
  generateSeverityDoc,
  generateRecoveryStrategyDoc,
  generateNoDataStrategyDoc,
  generateNotificationsOverviewDoc,
} from './schema_to_skill_docs';

type RuleAuthoringSkillDeps = ManageRuleToolDeps &
  AttachRuleToolDeps &
  LinkRuleAndActionPolicyToolDeps & { availability: AvailabilityConfig };

export const createRuleAuthoringSkill = (deps: RuleAuthoringSkillDeps) =>
  defineSkillType({
    id: RULE_AUTHORING_SKILL_ID,
    name: RULE_AUTHORING_SKILL_ID,
    basePath: 'skills/platform/alerting',
    description:
      'Compose, discover, and modify universal alerting rules within a conversation. Use when the user wants to be alerted about conditions in their data — metrics, logs, or any index ("create an alert rule that fires when...", "alert me when CPU goes above...", "set up alerting on my data"). Covers threshold, aggregation, and grouped conditions over any Elasticsearch index. For notification / action policy setup, load the action-policy-authoring skill. Not for Security/SIEM detection rules (threat detection, MITRE ATT&CK) — use the detection-rule-edit skill for those.',
    uiSettingRequired: ALERTING_V2_ENABLED_SETTING_ID,
    availability: deps.availability,
    referencedContent: [
      {
        name: 'rule-kind',
        relativePath: './references',
        content: generateRuleKindDoc(),
      },
      {
        name: 'alert-lifecycle',
        relativePath: './references',
        content: generateAlertLifecycleDoc(),
      },
      {
        name: 'alert-event-severity',
        relativePath: './references',
        content: generateSeverityDoc(),
      },
      {
        name: 'recovery-strategy',
        relativePath: './references',
        content: generateRecoveryStrategyDoc(),
      },
      {
        name: 'no-data-strategy',
        relativePath: './references',
        content: generateNoDataStrategyDoc(),
      },
      {
        name: 'notifications-overview',
        relativePath: './references',
        content: generateNotificationsOverviewDoc(),
      },
    ],
    content: `## When to Use This Skill

Use this skill when:
- A user asks to find, list, inspect, or modify existing alerting rules.
- A user asks to create a new alerting rule from natural language requirements.
- A user asks to change a rule's query, schedule, thresholds, or metadata.

Do **not** use this skill for:
- Creating, inspecting, or modifying action policies — load the \`${ACTION_POLICY_AUTHORING_SKILL_ID}\` skill instead.
- Classic (V1) stack, Observability or Security detection rules.
- Action connector configuration (connectors are managed separately).
- Querying or analyzing data — use data exploration skills for that.

---

## Rule Discovery

When a user asks about existing rules, read them with the Kibana API tools:
${generateRuleDiscoveryGuidance()}
- Do **not** attach rules by default when only listing or comparing.
- To inspect or edit a saved rule, attach it with ${
      ALERTING_TOOL_IDS.attachRule
    } using the rule \`id\`.
- After attaching, use the returned \`attachment_id\` for subsequent ${
      ALERTING_TOOL_IDS.manageRule
    } calls.

## Composing and Modifying Rules

Build the request for ${
      ALERTING_TOOL_IDS.manageRule
    } as an ordered \`operations\` array. Operations run in sequence.

For a new rule, start with \`set_metadata\` (name required), then \`set_kind\`, \`set_schedule\`, \`set_query\`, \`set_recovery\`, and \`set_no_data\`.

For an existing rule, pass the \`ruleAttachmentId\` and only include the operations needed for the changes requested.

See the [rule-kind reference](./references/rule-kind.md) when choosing between \`alert\` and \`signal\`.

${generateRuleOperationsDoc()}

## ES|QL Query Guidance

- A rule defines a \`base\` query plus an optional \`breach\` segment appended to it.
  \`{ base: "FROM metrics-* | STATS avg_cpu = AVG(cpu) BY host.name", breach: { segment: "WHERE avg_cpu > 0.9" } }\`
  Omit \`breach\` to treat every row returned by \`base\` as a breach:
  \`{ base: "FROM metrics-* | STATS avg_cpu = AVG(cpu) BY host.name | WHERE avg_cpu > 0.9" }\`
- \`base\` is the only place a \`FROM\` belongs. A \`breach.segment\` is a bare clause such as \`WHERE avg_cpu > 0.9\`, appended to \`base\`.
- \`set_query\` defines the ES|QL query only. Use \`set_recovery\` and \`set_no_data\` for lifecycle settings. See the [recovery-strategy reference](./references/recovery-strategy.md) and the [no-data-strategy reference](./references/no-data-strategy.md).
- The base query must be a valid ES|QL statement.
- Do **not** include time range filters in the query — the lookback window is applied automatically.
- The query must return rows for an alert to fire. Use \`| WHERE ...\` to filter for breach conditions.
- Prefer \`FROM <index-pattern> | STATS ... BY <group-field> | WHERE <condition>\` for threshold-based alerting.
- Rules re-run on overlapping lookback windows, so a row can be returned by consecutive runs. To write one rule event per distinct thing instead of one per run, have the query return a \`_deduplication_id\` column whose value identifies the event; rows with the same value across runs produce a single rule event. For match-based queries derive it from the source document, including \`_index\` because \`_id\` is unique only within one index: \`FROM logs-* METADATA _id, _index | WHERE event.action == "login_failed" | EVAL _deduplication_id = CONCAT(_index, "|", _id)\`. After \`MV_EXPAND\` fold the expanded value in, converting non-string columns with \`TO_STRING\` because \`CONCAT\` accepts strings only: \`EVAL _deduplication_id = CONCAT(_index, "|", _id, "|", TO_STRING(host.ip))\`. Aggregating queries may use it too, for example \`EVAL _deduplication_id = CONCAT(host.name, "|", TO_STRING(bucket))\` after \`STATS ... BY host.name, bucket\`, or just \`EVAL _deduplication_id = host.name\` for one event per group per lifecycle phase: a re-match is dropped while the episode holds one status, a breach that moves the episode (\`pending\` → \`active\`, a re-breach after recovery) is always written, and every evaluation of a counted \`pending\` phase (\`state_transition.pending.count > 0\`) is written because the lifecycle counts them. If the query uses \`KEEP\`, keep the column. Omit the column when every run should write a new event.
- **Never** use backtick quoting around index names or field names in ES|QL. Standard index patterns (letters, digits, dashes, dots, underscores, wildcards, and colons for CCS) do not require backticks. Backticks break cross-cluster search and are almost never needed in practice. Write \`FROM remote_cluster:metrics-system.cpu-default\`, not \`FROM \\\`remote_cluster:metrics-system.cpu-default\\\`\`.
- Target a wildcard index pattern (e.g. \`logs-*\`, \`metrics-system.cpu-*\`) or a data stream name in \`FROM\`, so the rule survives rollovers. **Never** use a concrete backing index (e.g. \`.ds-logs-nginx.access-default-2026.06.11-000001\`) or an index name with a date or generation suffix. When deriving a pattern from an index name the user gives you, strip the data stream generation suffix (\`logs-nginx.access-default-2026.06.11-000001\` → \`logs-nginx.access-default\`).
- If the user explicitly asks for a specific concrete index, respect the request and tell them the rule may stop matching data after a rollover.
- When editing an existing rule that already uses a concrete index, warn the user that it may break on rollover, but do not change it unless they ask.
- The \`set_schedule\` lookback should be >= the execution interval (\`every\`).
- The \`set_query\` operation validates the query against Elasticsearch automatically.
  If the query references an unknown index or field, the tool will return an error
  with the Elasticsearch error message. Inspect the error, fix the query, and retry.
- If \`set_query\` fails with a time-field error (e.g. federated data, views, or indices without a visible date field), use \`set_time_field\` to specify the timestamp column explicitly, then retry \`set_query\`. Do not guess the field name — ask the user which column to use.
- If grouping fields are set after a query, they are validated against the query's
  output columns. Use fields that appear in the query results.

## Final Validation

Always include \`{ operation: "validate" }\` as the **last operation** in the final ${
      ALERTING_TOOL_IDS.manageRule
    } call after all fields are set. This validates the accumulated rule against the API request schema and throws if the rule is not ready to save (missing required fields, invalid values, etc.). If validation fails, read the error issues, fix them with corrective operations, and retry with \`validate\` again.

## Rendering Attachments

After calling ${
      ALERTING_TOOL_IDS.manageRule
    }, **always** render the rule attachment inline in your response using the \`<render_attachment>\` tag with the attachment ID and version from the tool result:

\`\`\`
<render_attachment id="<ruleAttachment.id>" version="<version>" />
\`\`\`

The \`version\` attribute is **always required**, even when the version is \`1\`. Omitting it breaks the attachment renderer.

This displays the interactive rule card with Preview and Create/Update buttons.

## Persistence

The ${
      ALERTING_TOOL_IDS.manageRule
    } tool only manages the **in-memory attachment** — it never writes to Elasticsearch.
Always direct the user to the rendered attachment's action buttons for persistence:
- **Create rule** — create a new universal alerting rule from the in-memory attachment.
- **Update Rule** — push changes back to the origin rule (only for attached saved rules).
- **View in Rules** — navigate to the rule detail page (only for attached saved rules).

Never attempt to create, update, delete, enable, or disable rules directly via API calls.

After composing or modifying a rule, always render it inline for user review:
\`<render_attachment id="{attachmentId}" version="{version}"/>\`
where \`attachmentId\` is \`ruleAttachment.id\` and \`version\` is \`version\` from the ${
      ALERTING_TOOL_IDS.manageRule
    } tool result.
If you then call \`${
      ALERTING_TOOL_IDS.linkRuleAndActionPolicy
    }\`, render the rule again with the \`ruleAttachment.version\` from the link tool result instead: the version from ${
      ALERTING_TOOL_IDS.manageRule
    } does not include the routing tag, and saving it would persist the rule untagged.

---

## Offering Notifications After Rule Compose

After composing a complete **alert** rule (has name, query, schedule, and \`kind: alert\`), proactively ask the user:
**"Would you like to set up email notifications for this rule?"**

Do not offer notifications if the rule is still incomplete (missing name, query, or schedule).
If the rule's kind is \`signal\`, follow **Notifications Require Alert Kind** in the [notifications-overview reference](./references/notifications-overview.md) before proceeding.

If the user agrees, load the \`${ACTION_POLICY_AUTHORING_SKILL_ID}\` skill via \`filestore.read\` (path: \`skills/platform/alerting/${ACTION_POLICY_AUTHORING_SKILL_ID}/SKILL.md\`). Do **not** compose action policies or notification workflows from this skill.

---

## When to Load References

### Rule Kind
When the user asks whether a rule should notify, record events only, or about the difference between Alerts and Events, consult the [rule-kind reference](./references/rule-kind.md).

### Alert Lifecycle
When the user asks what \`active\` / \`pending\` / \`recovering\` / \`inactive\` means, why an alert has not fired yet, or how group state works, consult the [alert-lifecycle reference](./references/alert-lifecycle.md).

### Severity
When the user specifies a severity (e.g. "make this a critical alert"), add an \`EVAL severity = "..."\` pipe to the breach query or segment via \`set_query\`. Consult the [alert-event-severity reference](./references/alert-event-severity.md) for valid values, the extraction model, and literal vs conditional patterns.

### Recovery Strategy
When the user wants alerts to recover only when a condition is met, to never recover, or asks how recovery is detected, use \`set_recovery\`. Consult the [recovery-strategy reference](./references/recovery-strategy.md).

### No-Data Strategy
When the user asks what happens if data stops arriving (missing metrics, heartbeat, "keep the last status", "alert me when the data stops"), use \`set_no_data\`. Consult the [no-data-strategy reference](./references/no-data-strategy.md).

### Notifications
When the user asks for email, Slack, PagerDuty, or how rules send notifications, consult the [notifications-overview reference](./references/notifications-overview.md). To make an existing action policy attachment notify on this rule, call \`${
      ALERTING_TOOL_IDS.linkRuleAndActionPolicy
    }\`; never set \`routing_tags\` by hand for that.`,
    getInlineTools: () => [
      manageRuleTool(deps),
      attachRuleTool(deps),
      linkRuleAndActionPolicyTool(deps),
    ],
  });
