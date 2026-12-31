/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { stringify } from 'yaml';
import { IF_CONDITION_MAX_LENGTH } from '@kbn/workflows';
import { SLACK_MESSAGE_EVENT_ID } from '@kbn/connector-specs';
import { ELASTIC_APPS_SLACK_CONNECTOR_ID } from '@kbn/elastic-apps-common';
import { SIGNIFICANT_EVENTS_ALERT_SOURCE } from '@kbn/significant-events-schema';
import {
  CLASSIC_ALERT_SOURCE,
  EXTERNAL_ALERT_SOURCE,
  UNIVERSAL_ALERT_SOURCE,
} from '../../../common/automation_limits';
import { parsePresetSchedule } from '../../../common/automation_schedule';
import type { InvestigationNotificationDestination } from '../../../common';
import type { NightshiftAutomationAttributes, NightshiftTriggerRow, OverlapPolicy } from './types';
import {
  getAlertSourceFiltersTooLongMessage,
  getNoAvailableAlertTriggerMessage,
  getSignificantEventTriggerUnavailableMessage,
  getSlackFiltersTooLongMessage,
} from '../../routes/error_messages';

// Defaults to the Elastic Slack app when no connector is selected; the channel remains user-selected.
export { ELASTIC_APPS_SLACK_CONNECTOR_ID };

export const ALERT_TRIGGER_TYPE = 'alerting.v1.alertStatusChanged';
const ALERT_V2_TRIGGER_TYPE = 'alerting.alertStatusChanged';
const AUTOMATION_TIMEOUT_MARGIN_SECONDS = 60;

// Top-level messages only, since replies are handled by the managed Slack thread workflow. Edits
// carry a subtype and are left out. Posts from other bots are allowed, so an alert another bot
// posts can start an investigation.
const SLACK_MESSAGE_EXCLUSIONS = [
  'event.workspace:*',
  'not event.threadId:*',
  '(not event.subtype:* or event.subtype:bot_message or event.subtype:file_share)',
];

// The message's thread, keyed by the Relay's thread key so a later reply or mention in it continues
// the investigation. Only top-level messages trigger, so each message is its own thread.
const SLACK_THREAD = {
  workspace: '{{ event.workspace }}',
  channel: '{{ event.channel }}',
  thread_ts: '{{ event.messageId }}',
  external_conversation_id: '{{ event.externalConversationId }}',
};

// Bound trigger evidence independently from the operator's additional instructions.
export const SLACK_MESSAGE_TEXT_LIMIT = 4000;

const SLACK_MESSAGE_PROMPT = `Slack message from {{ event.botName | default: event.sender | default: event.botId }} in channel {{ event.channel }}:\n\n{{ event.text | truncate: ${SLACK_MESSAGE_TEXT_LIMIT} }}`;

export type AlertRow = Extract<NightshiftTriggerRow, { kind: 'alert' }>;
export type SlackRow = Extract<NightshiftTriggerRow, { kind: 'slack' }>;

// Maps our OverlapPolicy type to workflow engine concurrency strategy strings.
const OVERLAP_POLICY_TO_STRATEGY: Record<OverlapPolicy, string> = {
  drop: 'drop',
  cancel_in_progress: 'cancel-in-progress',
  queue: 'queue',
};

/** Generates a workflow document from an automation, serializing user input safely. */
export function generateWorkflowYaml({
  automationId,
  automation,
  serviceAccountId,
  universalAlerts = true,
}: {
  automationId: string;
  automation: NightshiftAutomationAttributes;
  universalAlerts?: boolean;
  /** The account the automation runs as (`settings.run_as`); unbound when omitted. */
  serviceAccountId?: string;
}): string {
  const alertRows = automation.trigger.rows.flatMap((row): AlertRow[] => {
    if (row.kind === 'alert') return [row];
    if (row.kind === 'significant_event') {
      if (!universalAlerts) throw new Error(getSignificantEventTriggerUnavailableMessage());
      return [
        {
          kind: 'alert',
          alertSources: [SIGNIFICANT_EVENTS_ALERT_SOURCE],
          severities: row.severities,
        },
      ];
    }
    return [];
  });
  const slackRows = automation.trigger.rows.filter(isSlackRow);
  const schedule = automation.trigger.rows.find((row) => row.kind === 'schedule');
  const classicRows = alertRows.filter(passesClassic);
  const universalRows = universalAlerts ? alertRows.filter(passesUniversal) : [];
  if (alertRows.some((row) => !passesClassic(row) && !(universalAlerts && passesUniversal(row)))) {
    throw new Error(getNoAvailableAlertTriggerMessage());
  }
  const hasMultipleTriggers =
    Number(classicRows.length > 0) +
      Number(universalRows.length > 0) +
      Number(slackRows.length > 0) +
      Number(Boolean(schedule)) >
    1;
  const alertWorkflow =
    classicRows.length > 0 || (alertRows.length === 0 && slackRows.length === 0 && !schedule)
      ? generateAlertWorkflow(automationId, automation, classicRows, hasMultipleTriggers)
      : undefined;
  const alertV2Workflow =
    universalRows.length > 0
      ? generateAlertV2Workflow(automationId, automation, universalRows)
      : undefined;
  const slackWorkflow =
    slackRows.length > 0
      ? generateSlackWorkflow(automationId, automation, slackRows, hasMultipleTriggers)
      : undefined;
  const scheduledWorkflow = schedule
    ? generateScheduledWorkflow(automationId, automation, schedule)
    : undefined;
  const workflowParts = [scheduledWorkflow, alertWorkflow, alertV2Workflow, slackWorkflow].filter(
    (part) => part !== undefined
  );

  const strategy = automation.runtime.overlapPolicy
    ? OVERLAP_POLICY_TO_STRATEGY[automation.runtime.overlapPolicy]
    : 'drop';

  const workflowObj = {
    name: automation.name,
    enabled: automation.isEnabled,
    tags: ['nightshift', 'automation'],
    settings: {
      ...(serviceAccountId ? { run_as: serviceAccountId } : {}),
      // The automation starts first and waits for the investigation, so its deadline
      // needs extra time for setup and returning the investigation result.
      ...(automation.runtime.timeoutSeconds !== undefined
        ? { timeout: `${automation.runtime.timeoutSeconds + AUTOMATION_TIMEOUT_MARGIN_SECONDS}s` }
        : {}),
      concurrency: {
        key: buildWorkflowConcurrencyKey(automationId, alertRows.length > 0, slackRows.length > 0),
        strategy,
        max: 1,
      },
    },
    triggers: [
      ...(alertWorkflow?.triggers ?? []),
      ...(alertV2Workflow?.triggers ?? []),
      ...(slackWorkflow?.triggers ?? []),
      ...(scheduledWorkflow?.triggers ?? []),
    ],
    steps: workflowParts.flatMap((part) =>
      hasMultipleTriggers ? [guardedStep(part.kind, part.triggers[0].type, part.steps)] : part.steps
    ),
  };

  return stringify(workflowObj, { lineWidth: 0 });
}

function generateAlertWorkflow(
  automationId: string,
  automation: NightshiftAutomationAttributes,
  alertRows: Array<Extract<NightshiftTriggerRow, { kind: 'alert' }>>,
  hasMultipleTriggers: boolean
) {
  const condition = buildCondition(alertRows, ALERT_STATUS_CONDITION, false);
  const notificationDestinations = buildNotificationDestinations(automationId, automation, 'alert');

  return {
    kind: 'alert' as const,
    triggers: [
      alertRows.length > 0
        ? {
            type: ALERT_TRIGGER_TYPE,
            ...(condition ? { on: { condition } } : {}),
          }
        : { type: 'manual' },
    ],
    steps: [
      {
        name: hasMultipleTriggers ? 'trigger_investigation_alert' : 'trigger_investigation',
        type: 'nightshift.triggerInvestigation',
        ...(alertRows.length > 0 ? { if: ALERT_ACTIVE_STEP_CONDITION } : {}),
        with: {
          automation_id: automationId,
          subject_type: alertRows.length > 0 ? 'alert' : 'manual',
          subject_id: alertRows.length > 0 ? '{{ event.alert.uuid }}' : automationId,
          title: alertRows.length > 0 ? '{{ event.rule.name }}' : automation.name,
          summary: automation.name,
          trigger_type: 'automatic',
          ...(automation.execution.promptTemplate
            ? alertRows.length > 0
              ? { instructions: automation.execution.promptTemplate }
              : { message: automation.execution.promptTemplate }
            : {}),
          ...(automation.runtime.timeoutSeconds !== undefined
            ? { timeout_seconds: automation.runtime.timeoutSeconds }
            : {}),
          ...(alertRows.length > 0 ? { context: buildAlertContext() } : {}),
          ...(notificationDestinations ? { notificationDestinations } : {}),
        },
      },
      ...(alertRows.length > 0 ? [RECOVERED_ALERT_STEP] : []),
    ],
  };
}

function generateAlertV2Workflow(
  automationId: string,
  automation: NightshiftAutomationAttributes,
  alertRows: AlertRow[]
) {
  const condition = buildCondition(alertRows, ALERT_V2_STATUS_CONDITION, true);
  const notificationDestinations = buildNotificationDestinations(automationId, automation, 'alert');

  return {
    kind: 'alert_v2' as const,
    triggers: [{ type: ALERT_V2_TRIGGER_TYPE, on: { condition } }],
    steps: [
      {
        name: 'trigger_investigation_alert_v2',
        type: 'nightshift.triggerInvestigation',
        if: ALERT_ACTIVE_STEP_CONDITION,
        with: {
          automation_id: automationId,
          subject_type: 'alert',
          subject_id: '{{ event.alert.id }}',
          title: '{{ event.rule.name | default: event.alert.id }}',
          summary: automation.name,
          trigger_type: 'automatic',
          ...(automation.execution.promptTemplate
            ? { instructions: automation.execution.promptTemplate }
            : {}),
          ...(automation.runtime.timeoutSeconds !== undefined
            ? { timeout_seconds: automation.runtime.timeoutSeconds }
            : {}),
          ...(notificationDestinations ? { notificationDestinations } : {}),
        },
      },
      RECOVERED_ALERT_V2_STEP,
    ],
  };
}

const ALERT_ACTIVE_STEP_CONDITION = "${{ event.alert.status == 'active' }}";

const RECOVERED_ALERT_V2_STEP = {
  name: 'follow_up_recovered_alert_v2',
  type: 'nightshift.followUpRecoveredAlert',
  if: "${{ event.alert.status == 'inactive' }}",
  with: {
    alert_uuid: '{{ event.alert.id }}',
    alert_id: '{{ event.alert.groupHash }}',
    recovered_at: '{{ event.timestamp }}',
    rule_id: '${{ event.rule.id }}',
    rule_name: '${{ event.rule.name }}',
    rule_tags: '${{ event.rule.tags }}',
  },
};

/**
 * Continues the open investigation that holds a recovered alert with the recovery brief, or does
 * nothing when no open investigation holds it. It never starts an investigation, so it does not
 * consume the automation's daily limit.
 */
const RECOVERED_ALERT_STEP = {
  name: 'follow_up_recovered_alert',
  type: 'nightshift.followUpRecoveredAlert',
  if: "${{ event.alert.status == 'recovered' }}",
  with: {
    alert_uuid: '{{ event.alert.uuid }}',
    alert_id: '${{ event.alert.id }}',
    alert_start: '${{ event.alert.start }}',
    // Stamped when the event is dispatched to workflows, after the rule run that found the alert
    // recovered has saved its state.
    recovered_at: '{{ event.timestamp }}',
    rule_id: '{{ event.rule.id }}',
    rule_name: '${{ event.rule.name }}',
    rule_type_id: '{{ event.rule.ruleTypeId }}',
    rule_tags: '${{ event.rule.tags }}',
  },
};

function buildAlertContext() {
  return {
    alerts: [
      {
        id: '${{ event.alert.uuid }}',
        rule_id: '${{ event.rule.id }}',
        rule_name: '${{ event.rule.name }}',
        rule_type_id: '${{ event.rule.ruleTypeId }}',
        rule_category: '${{ event.rule.ruleTypeName }}',
        status: '${{ event.alert.status }}',
        start:
          '{{ event.alert.start | default: execution.startedAt | date: "%Y-%m-%dT%H:%M:%S.%L%:z" }}',
        rule_tags: '${{ event.rule.tags }}',
      },
    ],
  };
}

function generateScheduledWorkflow(
  automationId: string,
  automation: NightshiftAutomationAttributes,
  schedule: Extract<NightshiftTriggerRow, { kind: 'schedule' }>
) {
  const parsed = parsePresetSchedule(schedule);
  if (!parsed.success) throw new Error(parsed.error);
  const notificationDestinations = buildNotificationDestinations(
    automationId,
    automation,
    'schedule'
  );

  return {
    kind: 'schedule' as const,
    triggers: [parsed.trigger],
    steps: [
      {
        name: 'trigger_investigation',
        type: 'nightshift.triggerInvestigation',
        with: {
          automation_id: automationId,
          subject_type: 'manual',
          subject_id: `scheduled-${automationId}-{{ event.scheduledFor | default: execution.id }}`,
          title: automation.name,
          summary: automation.name,
          trigger_type: 'automatic',
          ...(automation.execution.promptTemplate
            ? { message: `Instructions:\n${automation.execution.promptTemplate}` }
            : {}),
          ...(automation.runtime.timeoutSeconds !== undefined
            ? { timeout_seconds: automation.runtime.timeoutSeconds }
            : {}),
          ...(notificationDestinations ? { notificationDestinations } : {}),
        },
      },
    ],
  };
}

type TriggerKind = 'alert' | 'alert_v2' | 'slack' | 'schedule';

/**
 * One investigation per alert and per Slack message, so a new one does not cancel or drop the
 * previous one. An alert's recovery is keyed apart from its activation, so it is not dropped while
 * the activation's run is still in progress. Scheduled runs have no event payload and share one
 * concurrency key per automation.
 */
const ALERT_CONCURRENCY_SUFFIX =
  '{{ event.alert.uuid }}{{ event.alert.id }}-{{ event.alert.status }}';
const SLACK_CONCURRENCY_SUFFIX = '{{ event.channel }}-{{ event.messageId }}';

function buildConcurrencyKey(
  kind: TriggerKind,
  automationId: string,
  hasAlertRows: boolean
): string {
  if (kind === 'slack') return `${automationId}-${SLACK_CONCURRENCY_SUFFIX}`;
  return hasAlertRows ? `${automationId}-${ALERT_CONCURRENCY_SUFFIX}` : automationId;
}

// A run only has the payload of the trigger that fired, and a missing variable renders as empty,
// so the key can name both kinds.
function buildWorkflowConcurrencyKey(
  automationId: string,
  hasAlertRows: boolean,
  hasSlackRows: boolean
): string {
  if (hasAlertRows && hasSlackRows) {
    return `${automationId}-${ALERT_CONCURRENCY_SUFFIX}${SLACK_CONCURRENCY_SUFFIX}`;
  }
  return buildConcurrencyKey(hasSlackRows ? 'slack' : 'alert', automationId, hasAlertRows);
}

function guardedStep(
  kind: TriggerKind,
  triggerType: string,
  steps: unknown[]
): Record<string, unknown> {
  return {
    name: `on_${kind}_trigger`,
    type: 'if',
    condition: `\${{ execution.triggeredBy == '${triggerType}' }}`,
    steps,
  };
}

function generateSlackWorkflow(
  automationId: string,
  automation: NightshiftAutomationAttributes,
  slackRows: SlackRow[],
  hasMultipleTriggers: boolean
) {
  const notificationDestinations = buildNotificationDestinations(automationId, automation, 'slack');
  const condition = buildSlackCondition(slackRows);
  // One trigger combines all Slack rows so a message matching several rows starts only one run.
  return {
    kind: 'slack' as const,
    triggers: [
      {
        type: SLACK_MESSAGE_EVENT_ID,
        'connector-id': ELASTIC_APPS_SLACK_CONNECTOR_ID,
        ...(condition ? { on: { condition } } : {}),
      },
    ],
    steps: [
      {
        name: hasMultipleTriggers ? 'trigger_investigation_slack' : 'trigger_investigation',
        type: 'nightshift.triggerInvestigation',
        with: {
          automation_id: automationId,
          subject_type: 'slack_thread',
          slack_thread: SLACK_THREAD,
          title: automation.name,
          trigger_type: 'automatic',
          instructions: automation.execution.promptTemplate ?? '',
          message: SLACK_MESSAGE_PROMPT,
          ...(automation.runtime.timeoutSeconds !== undefined
            ? { timeout_seconds: automation.runtime.timeoutSeconds }
            : {}),
          ...(notificationDestinations ? { notificationDestinations } : {}),
        },
      },
    ],
  };
}

/**
 * The Slack destination the investigation posts its progress and outcome to, copied onto the run
 * so delivery needs no automation lookup.
 *
 * `channel` mode posts to the configured channel. `thread` mode only makes sense for a run started
 * by a Slack message: it replies under that message, so the first notification joins the thread
 * and does not start a new one. An alert-triggered run has no message to reply to, so it gets no
 * destination in `thread` mode.
 */
function buildNotificationDestinations(
  automationId: string,
  automation: NightshiftAutomationAttributes,
  kind: TriggerKind
): InvestigationNotificationDestination[] | undefined {
  const destinations: InvestigationNotificationDestination[] = [];
  for (const completion of automation.completions) {
    if (completion.action !== 'post_to_slack') {
      continue;
    }
    const base = {
      type: 'slack' as const,
      connector_id: completion.connectorId ?? ELASTIC_APPS_SLACK_CONNECTOR_ID,
      automation_id: automationId,
      automation_name: automation.name,
    };
    if (completion.targetMode === 'channel' && completion.destination) {
      destinations.push({ ...base, params: { channel: completion.destination } });
    } else if (completion.targetMode === 'thread' && kind === 'slack') {
      destinations.push({
        ...base,
        params: { channel: '{{ event.channel }}', thread_ts: '{{ event.messageId }}' },
      });
    }
  }
  return destinations.length > 0 ? destinations : undefined;
}

export function isSlackRow(row: NightshiftTriggerRow): row is SlackRow {
  return row.kind === 'slack';
}

export function isAlertRow(row: NightshiftTriggerRow): row is AlertRow {
  return row.kind === 'alert';
}

/**
 * KQL over the `slack2.message` event payload: the fixed exclusions, then the row filters.
 *
 * `channels` and `users` are matched against `event.channel` and `event.sender`, which are Slack
 * ids, so a channel name never matches. `bots` are matched by app id, bot id or bot name. The
 * message filter is a case sensitive contains check, see `buildMessageFilterTerms`. KQL cannot
 * express a regex filter, so the trigger step checks it, see `matchesSlackMessageFilters` in `message_filter.ts`. A row
 * with no filters matches every message the exclusions let through.
 */
function buildSlackCondition(rows: SlackRow[]): string {
  const exclusions = SLACK_MESSAGE_EXCLUSIONS.join(' and ');
  const rowConditions = rows.map(buildSlackRowCondition);
  if (rowConditions.some((c) => c === '')) return exclusions;
  const rowFilter =
    rowConditions.length === 1 ? rowConditions[0] : rowConditions.map((c) => `(${c})`).join(' or ');
  const condition = `${exclusions} and (${rowFilter})`;
  // The workflow API saves a longer condition as an invalid, disabled workflow without an error.
  if (condition.length > IF_CONDITION_MAX_LENGTH) {
    throw new Error(getSlackFiltersTooLongMessage());
  }
  return condition;
}

export function buildSlackRowCondition(row: SlackRow): string {
  const parts: string[] = [];

  const channels = cleanValues(row.channels);
  if (channels.length > 0) {
    parts.push(kqlOneOf('event.channel', channels));
  }

  const users = cleanValues(row.users);
  if (users.length > 0) {
    parts.push(kqlOneOf('event.sender', users));
  }

  const bots = cleanValues(row.bots);
  if (bots.length > 0) {
    parts.push(buildBotCondition(bots));
  }

  const messageFilter = row.messageFilter?.trim();
  if (messageFilter && row.messageFilterMatchMode !== 'regex') {
    parts.push(buildMessageFilterTerms(messageFilter));
  }

  return parts.join(' and ');
}

/**
 * Matches a post from any of the given apps or bots. Each value is compared with the app id, the
 * bot id and the bot name, so the user can enter whichever one they have.
 */
function buildBotCondition(bots: string[]): string {
  const fields = ['event.appId', 'event.botId', 'event.botName'];
  return `(${fields.map((field) => kqlOneOf(field, bots)).join(' or ')})`;
}

/**
 * The message filter as one unquoted wildcard term. A quoted value is compared for equality with
 * the whole field by the in-memory evaluator, so it cannot express "contains". Wildcards are case
 * sensitive.
 */
function buildMessageFilterTerms(messageFilter: string): string {
  return `event.text: *${escapeKqlWildcardTerm(messageFilter)}*`;
}

/**
 * Escapes KQL syntax characters, and writes every whitespace character as a unicode escape.
 *
 * The KQL grammar ends an unquoted value at "not" followed by whitespace, including the end of a
 * word such as "cannot", and `\not` cannot escape it because the grammar reads `\n` first. The
 * keywords `and` and `or` are also only recognised between whitespace characters. An escaped
 * whitespace character is never seen as whitespace by those rules, but still parses to the same
 * character, so the phrase stays literal text and keeps its order.
 *
 * This works around a KQL parser bug, https://github.com/elastic/kibana/issues/297569. Once it is
 * fixed, the whitespace escaping can be removed.
 */
function escapeKqlWildcardTerm(text: string): string {
  return text
    .replace(/[\\():<>"*{}]/g, '\\$&')
    .replace(/[ \t\r\n ]/g, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function cleanValues(values: string[] | undefined): string[] {
  return (values ?? []).map((v) => v.trim()).filter(Boolean);
}

function kqlOneOf(field: string, values: string[]): string {
  const clauses = values.map((v) => `${field}:"${escapeKql(v)}"`);
  return clauses.length === 1 ? clauses[0] : `(${clauses.join(' or ')})`;
}

export function passesClassic({ alertSources, alertSourceMode }: AlertRow): boolean {
  const sources = cleanValues(alertSources);
  if (sources.length === 0) return true;
  return sources.includes(CLASSIC_ALERT_SOURCE) === (alertSourceMode !== 'exclude');
}

function universalSources({ alertSources }: AlertRow): string[] {
  return cleanValues(alertSources).filter((source) => source !== CLASSIC_ALERT_SOURCE);
}

/**
 * Rule type, action group and message filters need fields only classic alerts carry: the
 * universal alert event has no rule type or action group, and its episode has no reason.
 */
export function hasClassicOnlyFilters(row: AlertRow): boolean {
  return (
    cleanValues(row.ruleTypeIds).length > 0 ||
    cleanValues(row.actionGroups).length > 0 ||
    Boolean(row.messageFilter?.trim())
  );
}

function passesUniversal(row: AlertRow): boolean {
  if (hasClassicOnlyFilters(row)) return false;
  if (cleanValues(row.alertSources).length === 0 || row.alertSourceMode === 'exclude') return true;
  return universalSources(row).length > 0;
}

// Alerting v2 reserves the `elastic.` prefix for Elastic-produced events. Any other source besides `internal` is external.
const FIRST_PARTY_EVENT_SOURCES = `(event.source:"${UNIVERSAL_ALERT_SOURCE}" OR event.source:elastic.*)`;

function buildSourceCondition(row: AlertRow): string | undefined {
  const sources = universalSources(row);
  if (sources.length === 0) return undefined;
  const eventSources = sources.filter((source) => source !== EXTERNAL_ALERT_SOURCE);
  const clauses = [
    ...(eventSources.length > 0 ? [kqlOneOf('event.source', eventSources)] : []),
    ...(eventSources.length < sources.length ? [`NOT ${FIRST_PARTY_EVENT_SOURCES}`] : []),
  ];
  const clause = clauses.length === 1 ? clauses[0] : `(${clauses.join(' OR ')})`;
  return row.alertSourceMode === 'exclude' ? `NOT (${clause})` : clause;
}

function buildCondition(rows: AlertRow[], statusCondition: string, withSources: boolean): string {
  const rowConditions = rows
    .map((row) => buildRowCondition(row, statusCondition, withSources))
    .filter(Boolean);
  if (rowConditions.length === 0) return '';
  const condition =
    rowConditions.length === 1 ? rowConditions[0] : rowConditions.map((c) => `(${c})`).join(' OR ');
  if (condition.length > IF_CONDITION_MAX_LENGTH) {
    throw new Error(getAlertSourceFiltersTooLongMessage());
  }
  return condition;
}

const ALERT_STATUS_CONDITION = '(event.alert.status: "active" OR event.alert.status: "recovered")';

const ALERT_V2_STATUS_CONDITION =
  '((event.alert.status: "active" AND NOT event.alert.previousStatus: "recovering") OR event.alert.status: "inactive")';

/** The trigger condition of one alert row for classic alerts, without the message filter. */
export function buildClassicAlertRowCondition(row: AlertRow): string {
  return buildRowCondition(row, ALERT_STATUS_CONDITION, false);
}

function buildRowCondition(row: AlertRow, statusCondition: string, withSources: boolean): string {
  const parts: string[] = [statusCondition];

  if (row.severities?.length) {
    // Recoveries carry no severity and must still reach the investigation's follow-up step.
    parts.push(
      `(NOT event.alert.status: "active" OR ${kqlOneOf('event.alert.severity', row.severities)})`
    );
  }

  const sourceCondition = withSources ? buildSourceCondition(row) : undefined;
  if (sourceCondition) {
    parts.push(sourceCondition);
  }

  if (row.ruleNamePattern) {
    parts.push(`event.rule.name: *${escapeKqlWildcardTerm(row.ruleNamePattern)}*`);
  }

  const ruleTypeIds = cleanValues(row.ruleTypeIds);
  if (ruleTypeIds.length > 0) {
    parts.push(kqlOneOf('event.rule.ruleTypeId', ruleTypeIds));
  }

  const actionGroups = cleanValues(row.actionGroups);
  if (actionGroups.length > 0) {
    // A recovery carries its last scheduled action group, often none, and must still reach the
    // investigation's follow-up step.
    parts.push(
      `(NOT event.alert.status: "active" OR ${kqlOneOf('event.alert.actionGroup', actionGroups)})`
    );
  }

  const ruleMatchers = [
    ...(row.ruleNames ?? []).map((name) => `event.rule.name: "${escapeKql(name)}"`),
    ...(row.tags ?? []).map((tag) => `event.rule.tags: "${escapeKql(tag)}"`),
  ];
  if (ruleMatchers.length > 0) {
    parts.push(ruleMatchers.length === 1 ? ruleMatchers[0] : `(${ruleMatchers.join(' OR ')})`);
  }

  return parts.join(' AND ');
}

function escapeKql(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}
