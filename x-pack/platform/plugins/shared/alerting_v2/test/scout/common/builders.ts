/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';
import { parse, stringify } from 'yaml';
import { DEFAULT_EMAIL_PARAMS_TEMPLATE } from '@kbn/alerting-v2-constants';
import type {
  CreateActionPolicyDataInput,
  CreateExternalSourceData,
  CreateRuleData,
  RuleTemplateData,
} from '@kbn/alerting-v2-schemas';
import { noDataStrategy, recoveryStrategy } from '@kbn/alerting-v2-schemas';
import { encodeSeriesId } from '@kbn/alerting-v2-utils';
import type { AlertEvent } from '../../../server/resources/datastreams/alert_events';
import type { ExternalSourceSavedObjectAttributes } from '../../../server/saved_objects';
import { LOOKBACK_WINDOW, SCHEDULE_INTERVAL } from './constants';

/**
 * Defaults used by `buildCreateRuleData` so the integration specs only have to
 * spell out what makes each rule unique (typically `metadata.name`, the
 * `query.breach`, and the `state_transition` policy under test).
 *
 * Notes:
 * - `schedule` uses the minimum allowed interval (1m every / 1m lookback).
 *   Tests that need executions trigger them through the `_run` API.
 * - `state_transition: { pending: { count: 0 }, recovering: { count: 0 } }`
 *   drives the lifecycle straight to active/inactive, which is what most
 *   executor tests want. Tests that care about the lifecycle override it
 *   explicitly. Signal rules must opt out via `state_transition: undefined`
 *   because the schema forbids state_transition for `kind: 'signal'`.
 * - `recovery: { strategy: 'no_breach' }` so that, by default, rules recover
 *   whenever a previously-breaching group stops appearing in the breach query
 *   results, and `no_data: { strategy: 'ignore' }` so absence is not
 *   classified. Alert rules must carry both. Signal rules must opt out by
 *   passing `recovery: undefined` and `no_data: undefined`, because the schema
 *   forbids them on `kind: 'signal'`. Tests that override `query` should keep a
 *   recovering `recovery` strategy if they want the executor to emit recovery
 *   events.
 * - When a caller turns recovery off (`recovery: { strategy: 'manual' }`)
 *   without supplying its own `state_transition`, `buildCreateRuleData` strips
 *   the default `recovering` block, since the write API rejects an inert
 *   recovering delay when recovery never happens.
 */
const DEFAULTS: CreateRuleData = {
  kind: 'alert',
  metadata: { name: 'scout-rule' },
  schedule: { every: SCHEDULE_INTERVAL, lookback: LOOKBACK_WINDOW },
  recovery: { strategy: recoveryStrategy.no_breach },
  no_data: { strategy: noDataStrategy.ignore },
  query: { base: 'FROM logs-* | LIMIT 10' },
  time_field: '@timestamp',
  grouping: { fields: ['host.name'] },
  state_transition: { pending: { count: 0 }, recovering: { count: 0 } },
};

const ACTION_POLICY_DEFAULTS: CreateActionPolicyDataInput = {
  name: 'scout-action-policy',
  description: 'Scout action policy',
  destinations: [{ type: 'workflow', id: 'scout-workflow-id' }],
};

export type BuildCreateRuleDataInput = Partial<CreateRuleData>;

export const buildCreateRuleData = (input: BuildCreateRuleDataInput = {}): CreateRuleData => {
  const merged: CreateRuleData = { ...DEFAULTS, ...input };

  const recoveryEnabled =
    merged.recovery != null && merged.recovery.strategy !== recoveryStrategy.manual;

  if (!recoveryEnabled && input.state_transition === undefined && merged.state_transition != null) {
    const { recovering, ...rest } = merged.state_transition;
    merged.state_transition = rest;
  }

  return merged;
};

export const buildRuleTemplateData = (rule: BuildCreateRuleDataInput = {}): RuleTemplateData => ({
  engine: 'v2',
  rule: buildCreateRuleData(rule),
});

export const buildV1RuleTemplateAttributes = ({
  name = 'scout-v1-template',
  tags = ['v1-only'],
  engine,
}: { name?: string; tags?: string[]; engine?: string } = {}) => ({
  ...(engine ? { engine } : {}),
  name,
  tags,
  description: 'Alerting v1 rule template',
  ruleTypeId: '.index-threshold',
  schedule: { interval: '1m' },
  params: { threshold: [1000] },
});

export type BuildCreateActionPolicyDataInput = Partial<CreateActionPolicyDataInput>;

export const buildCreateActionPolicyData = (
  input: BuildCreateActionPolicyDataInput = {}
): CreateActionPolicyDataInput => ({
  ...ACTION_POLICY_DEFAULTS,
  ...input,
});

/** Builds a valid create external source body; any field can be overridden. */
export const buildCreateExternalSourceData = (
  input: Partial<CreateExternalSourceData> = {}
): CreateExternalSourceData => ({
  kind: 'alert',
  type: 'datadog',
  metadata: { name: 'Scout Datadog external source', routing_tags: ['scout'] },
  ...input,
});

/**
 * Minimal valid workflow YAML. Action policy specs only need the workflow to
 * exist and be searchable by name so it can be picked as a destination, so the
 * body is deliberately a single no-op console step.
 *
 * `name` is emitted as a JSON string, which is also a valid YAML double-quoted
 * scalar, so callers can pass names containing `:` or `#` without producing
 * YAML that parses into something else.
 */
export const buildWorkflowYaml = (name: string): string => `name: ${JSON.stringify(name)}
enabled: true
description: Scout action policy destination
triggers:
  - type: manual
steps:
  - name: log
    type: console
    with:
      message: "scout"
`;

/**
 * Workflow YAML whose single step POSTs `{ marker }` to `path` through the `.http`
 * connector `connectorId`, so a spec can prove the connector resolved and ran.
 */
export const buildHttpConnectorWorkflowYaml = ({
  name,
  connectorId,
  path,
  marker,
}: {
  name: string;
  connectorId: string;
  path: string;
  marker: string;
}): string => `name: ${JSON.stringify(name)}
enabled: true
description: Scout action policy destination using a connector
triggers:
  - type: manual
steps:
  - name: notify
    type: http
    connector-id: ${JSON.stringify(connectorId)}
    with:
      method: POST
      path: ${JSON.stringify(path)}
      body:
        marker: ${JSON.stringify(marker)}
`;

/**
 * Workflow YAML that a simple email workflow saves: the default email message, with
 * `to` and `subject` filled in, sent through the `.email` connector `connectorId`.
 */
export const buildDefaultEmailWorkflowYaml = ({
  name,
  connectorId,
}: {
  name: string;
  connectorId: string;
}): string => {
  const { message } = parse(DEFAULT_EMAIL_PARAMS_TEMPLATE) as { message: string };

  return stringify({
    name,
    enabled: true,
    description: 'Scout simple workflow built from the default email template',
    triggers: [
      {
        type: 'manual',
        inputs: {
          type: 'object',
          properties: { payload: { $ref: '#/kibana/definitions/alertingV2NotificationGroup' } },
          required: ['payload'],
        },
      },
    ],
    steps: [
      {
        name: 'notify',
        type: 'email',
        'connector-id': connectorId,
        with: { to: ['ops@example.com'], subject: 'Scout default email', message },
      },
    ],
  });
};

export const buildActionPolicyDestinations = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    type: 'workflow' as const,
    id: `wf-${i}`,
  }));

/**
 * Returns an ISO timestamp `offsetMs` in the future (default: 24h).
 */
export const getSnoozeDate = (offsetMs: number = 86_400_000): string =>
  new Date(Date.now() + offsetMs).toISOString();
/**
 * The server only ever produces a group hash by hashing the grouping key, and
 * the API validates that shape, so specs derive theirs from a readable seed.
 */
export const buildGroupHash = (seed: string): string =>
  createHash('sha256').update(seed).digest('hex');

/**
 * Defaults used by `buildAlertEvent` so the integration specs only have to
 * spell out what makes each alert event unique.
 */
export type BuildAlertEventInput = Partial<AlertEvent>;

export const buildAlertEvent = (input: BuildAlertEventInput = {}): AlertEvent => {
  const now = new Date().toISOString();
  return {
    '@timestamp': now,
    scheduled_timestamp: now,
    rule: { id: 'scout-rule-id', version: 1 },
    group_hash: buildGroupHash('scout-group-hash'),
    data: {},
    status: 'breached',
    source: 'scout-test',
    type: 'alert',
    space_id: 'default',
    ...input,
  };
};

/**
 * Builds an external alert event (no `rule` field) for tests that exercise
 * the source-based episode path (e.g. PagerDuty, Opsgenie).
 */
export type BuildExternalAlertEventInput = Omit<Partial<AlertEvent>, 'rule'>;

export const buildExternalAlertEvent = (input: BuildExternalAlertEventInput = {}): AlertEvent => {
  const now = new Date().toISOString();
  return {
    '@timestamp': now,
    group_hash: buildGroupHash('external-group-hash'),
    data: {},
    status: 'breached',
    source: 'pagerduty',
    type: 'alert',
    space_id: 'default',
    ...input,
  } as AlertEvent;
};

/**
 * Derives the series id the series routes expect from a seeded event, using the
 * same owner rules as the server: rule-backed series are keyed by `rule.id`,
 * external ones by `source`.
 */
export const buildSeriesId = (event: AlertEvent): string => {
  const seriesId = encodeSeriesId({
    space_id: event.space_id,
    group_hash: event.group_hash,
    rule_id: event.rule?.id,
    source: event.source,
  });

  if (seriesId === null) {
    throw new Error('Cannot build a series id for an event without a rule or a source');
  }

  return seriesId;
};

const EXTERNAL_SOURCE_TIMESTAMP = '2026-01-01T00:00:00.000Z';

/**
 * Stored attributes for an external source saved object, for specs that seed it directly. Only
 * pass what makes each source unique; `metadata` replaces the default as a whole.
 */
export const buildExternalSourceAttributes = (
  overrides: Partial<ExternalSourceSavedObjectAttributes> = {}
): ExternalSourceSavedObjectAttributes => ({
  type: 'datadog',
  kind: 'alert',
  enabled: true,
  metadata: { name: 'Scout external source' },
  connector_id: 'scout-connector',
  version: 1,
  createdBy: null,
  updatedBy: null,
  createdAt: EXTERNAL_SOURCE_TIMESTAMP,
  updatedAt: EXTERNAL_SOURCE_TIMESTAMP,
  ...overrides,
});
