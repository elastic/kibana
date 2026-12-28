/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { EsClient } from '@kbn/scout-oblt';

/** The alerting v2 events data stream, which a rule's runs append to. */
const RULE_EVENTS_INDEX = '.rule-events';

const DEFAULT_SPACE_ID = 'default';

const MINUTE_MS = 60 * 1000;

export interface PlannedV2Alert {
  alertId: string;
  ruleId: string;
  spaceId: string;
  /** The values the rule grouped by, as they are stored in the `data` of an event. */
  group: Record<string, string>;
  /** Whether a later event recovers the alert. */
  recovered: boolean;
  /**
   * Whether a later event keeps the alert active with no group values, which is what the events of a
   * rule run after the first one look like.
   */
  continuedWithoutData?: boolean;
}

/** A rule to create, with the fields it groups by; none for a rule that does not group. */
export interface PlannedV2Rule {
  id: string;
  groupingFields: string[];
}

/** The v2 alerts one run will write, planned before any write so cleanup always has their ids. */
export interface PlannedV2Alerts {
  /** A rule that stays in place, so the alerts it raised are counted. */
  keptRuleId: string;
  /** A rule the test deletes after its alerts were written, so those alerts are not counted. */
  removedRuleId: string;
  rules: PlannedV2Rule[];
  ruleIds: string[];
  alerts: PlannedV2Alert[];
}

const CART_API_GROUP = {
  'orchestrator.cluster.name': 'scout-cluster',
  'kubernetes.namespace': 'checkout',
  'kubernetes.deployment.name': 'cart-api',
};

const IDENTITY_FIELDS = Object.keys(CART_API_GROUP);

/**
 * Plans the alerts of the archive's `scout-cluster/checkout/cart-api` deployment. In the test space the kept rule
 * has two active alerts (one has a later event without group values), a recovered one and one that
 * groups by the deployment name only, so its identity is incomplete. The removed rule has one active
 * alert. Two more rules carry the entity's values in the rows of their events without grouping by
 * them: one does not group at all and one groups by an unrelated field. Their alerts are not counted,
 * because only a field a rule grouped by identifies the alert. The default space gets one active
 * alert of the kept rule's id as a control: a query that ignored the request's space would count it.
 */
export const planV2Alerts = (testSpaceId: string): PlannedV2Alerts => {
  const runId = `entity-inventory-scout-v2-${randomUUID()}`;
  const keptRuleId = `${runId}-kept-rule`;
  const removedRuleId = `${runId}-removed-rule`;
  const ungroupedRuleId = `${runId}-ungrouped-rule`;
  const foreignGroupRuleId = `${runId}-foreign-group-rule`;
  const rules: PlannedV2Rule[] = [
    { id: keptRuleId, groupingFields: IDENTITY_FIELDS },
    { id: removedRuleId, groupingFields: IDENTITY_FIELDS },
    { id: ungroupedRuleId, groupingFields: [] },
    { id: foreignGroupRuleId, groupingFields: ['service.name'] },
  ];
  const alert = (
    name: string,
    overrides: Partial<Omit<PlannedV2Alert, 'alertId'>> = {}
  ): PlannedV2Alert => ({
    alertId: `${runId}-${name}`,
    ruleId: keptRuleId,
    spaceId: testSpaceId,
    group: CART_API_GROUP,
    recovered: false,
    ...overrides,
  });
  return {
    keptRuleId,
    removedRuleId,
    rules,
    ruleIds: rules.map(({ id }) => id),
    alerts: [
      alert('active-1'),
      alert('active-2', { continuedWithoutData: true }),
      alert('recovered', { recovered: true }),
      alert('name-only', { group: { 'kubernetes.deployment.name': 'cart-api' } }),
      alert('removed-rule', { ruleId: removedRuleId }),
      alert('ungrouped-rule', { ruleId: ungroupedRuleId }),
      alert('foreign-group-rule', { ruleId: foreignGroupRuleId }),
      alert('default-space', { spaceId: DEFAULT_SPACE_ID }),
    ],
  };
};

const buildEvent = (
  { alertId, ruleId, spaceId, group }: PlannedV2Alert,
  status: 'active' | 'inactive',
  at: Date
) => ({
  '@timestamp': at.toISOString(),
  type: 'alert',
  space_id: spaceId,
  rule: { id: ruleId, version: 1 },
  group_hash: alertId,
  status: status === 'active' ? 'breached' : 'recovered',
  alert: { id: alertId, status },
  // A recovery event carries no group values, as in a real rule run.
  data: status === 'active' ? group : {},
});

/**
 * Writes the planned alerts as events: an active event for each alert, and a later recovery event
 * for the recovered one. They are written just before the request, because the count only reads
 * events from the last day.
 */
export const seedV2Alerts = async (
  esClient: EsClient,
  { alerts }: PlannedV2Alerts
): Promise<void> => {
  const now = Date.now();
  // `create` rather than `index`: `.rule-events` is a data stream, which only accepts `create`.
  const operations = alerts.flatMap((alert) => [
    { create: { _index: RULE_EVENTS_INDEX } },
    buildEvent(alert, 'active', new Date(now - 10 * MINUTE_MS)),
    ...(alert.recovered
      ? [
          { create: { _index: RULE_EVENTS_INDEX } },
          buildEvent(alert, 'inactive', new Date(now - 5 * MINUTE_MS)),
        ]
      : []),
    ...(alert.continuedWithoutData
      ? [
          { create: { _index: RULE_EVENTS_INDEX } },
          { ...buildEvent(alert, 'active', new Date(now - 5 * MINUTE_MS)), data: {} },
        ]
      : []),
  ]);
  const { errors, items } = await esClient.bulk({ operations, refresh: 'wait_for' });
  if (errors) {
    const failures = items.flatMap(({ create }) =>
      create?.error ? [create.error.reason ?? 'unknown error'] : []
    );
    throw new Error(`Failed to seed the alerting v2 events: ${failures.join('; ')}`);
  }
};

/** Removes the events a run planned, by their rule ids, whether or not they were all written. */
export const cleanV2Alerts = async (
  esClient: EsClient,
  { ruleIds }: PlannedV2Alerts
): Promise<void> => {
  await esClient.deleteByQuery({
    index: RULE_EVENTS_INDEX,
    query: { terms: { 'rule.id': ruleIds } },
    conflicts: 'proceed',
    refresh: true,
    ignore_unavailable: true,
  });
};

/**
 * The body of a disabled rule, so it is stored but never runs and writes no events of its own. The
 * rule groups by the given fields, or not at all when there are none.
 */
export const buildDisabledRule = ({ id, groupingFields }: PlannedV2Rule) => ({
  id,
  enabled: false,
  kind: 'alert' as const,
  metadata: { name: `Entity inventory Scout rule ${id}` },
  time_field: '@timestamp',
  schedule: { every: '1m', lookback: '5m' },
  query: {
    base: 'FROM metrics-kubernetes.state_deployment-* | STATS n = COUNT(*) BY orchestrator.cluster.name, kubernetes.namespace, kubernetes.deployment.name',
    breach: { segment: 'WHERE n > 0' },
  },
  recovery: { strategy: 'no_breach' as const },
  no_data: { strategy: 'keep_last' as const },
  ...(groupingFields.length > 0 ? { grouping: { fields: groupingFields } } : {}),
  state_transition: { pending: { count: 0 }, recovering: { count: 0 } },
});
