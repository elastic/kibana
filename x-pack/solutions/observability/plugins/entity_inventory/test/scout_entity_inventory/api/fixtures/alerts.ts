/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import type { EsClient } from '@kbn/scout-oblt';
import { expect } from '@kbn/scout-oblt/api';

/**
 * The stack alerts-as-data write target Kibana provisions at boot: an alias over a concrete index on
 * stateful, a data stream on serverless. Its mapping keeps `kibana.alert.grouping.*` strings as
 * keywords, as a real stack rule writes them.
 */
const STACK_ALERTS_INDEX = '.alerts-stack.alerts-default';

// Kibana provisions the target asynchronously, so a cold run can reach the seeding before it exists.
// Well under the 60 s Scout hook timeout, which also covers authentication, creating the space and
// the bulk write, so a missing target fails with its own message and not as a hook timeout.
const ALERTS_TARGET_TIMEOUT_MS = 30_000;

const ALERT_TIMESTAMP = '2026-11-01T10:00:00.000Z';

const DEFAULT_SPACE_ID = 'default';

interface SeededAlert {
  uuid: string;
  status: 'active' | 'recovered';
  spaceId: string;
}

/** The alerts one run wrote, which is all its cleanup may remove. */
export interface SeededEntityAlerts {
  uuids: string[];
}

/**
 * Alerts grouped by the namespace and name of the archive's `checkout/cart-api` deployment. The test
 * space gets one active and one recovered alert, so it counts 1 there. The default space is the
 * control: it gets two active alerts, a different count, so a route that ignored the request's space
 * would read 2 in the test space.
 */
const buildSeededAlerts = (testSpaceId: string, runId: string): SeededAlert[] => [
  { uuid: `${runId}-test-space-active`, status: 'active', spaceId: testSpaceId },
  { uuid: `${runId}-test-space-recovered`, status: 'recovered', spaceId: testSpaceId },
  { uuid: `${runId}-default-active-1`, status: 'active', spaceId: DEFAULT_SPACE_ID },
  { uuid: `${runId}-default-active-2`, status: 'active', spaceId: DEFAULT_SPACE_ID },
];

const buildAlertDoc = ({ uuid, status, spaceId }: SeededAlert) => ({
  '@timestamp': ALERT_TIMESTAMP,
  'event.action': status === 'active' ? 'active' : 'close',
  'event.kind': 'signal',
  'kibana.alert.status': status,
  'kibana.alert.workflow_status': 'open',
  'kibana.alert.instance.id': 'checkout,cart-api',
  'kibana.alert.uuid': uuid,
  'kibana.alert.reason': `Entity inventory Scout alert (${status})`,
  'kibana.alert.rule.category': 'Elasticsearch query',
  'kibana.alert.rule.consumer': 'alerts',
  'kibana.alert.rule.producer': 'stackAlerts',
  'kibana.alert.rule.rule_type_id': '.es-query',
  'kibana.alert.rule.name': 'Entity inventory Scout rule',
  'kibana.alert.rule.uuid': 'entity-inventory-scout-rule',
  'kibana.alert.start': ALERT_TIMESTAMP,
  'kibana.alert.time_range': { gte: ALERT_TIMESTAMP },
  'kibana.alert.grouping': {
    kubernetes: { namespace: 'checkout', deployment: { name: 'cart-api' } },
  },
  'kibana.space_ids': [spaceId],
  'kibana.version': '8.0.0',
});

/** Removes the alerts a run seeded, by the ids it generated. */
export const cleanEntityAlerts = async (
  esClient: EsClient,
  { uuids }: SeededEntityAlerts
): Promise<void> => {
  await esClient.deleteByQuery({
    index: '.alerts-stack.*',
    query: { terms: { 'kibana.alert.uuid': uuids } },
    conflicts: 'proceed',
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Writes this run's alerts, with ids unique to it, once the alerts target exists. */
export const seedEntityAlerts = async (
  esClient: EsClient,
  testSpaceId: string
): Promise<SeededEntityAlerts> => {
  await expect
    .poll(() => esClient.indices.exists({ index: STACK_ALERTS_INDEX }), {
      timeout: ALERTS_TARGET_TIMEOUT_MS,
      message: `${STACK_ALERTS_INDEX} was not created`,
    })
    .toBe(true);

  const alerts = buildSeededAlerts(testSpaceId, `entity-inventory-scout-${randomUUID()}`);
  // `create` rather than `index`: on serverless the target is a data stream, which only accepts
  // `create` write operations.
  const operations = alerts.flatMap((alert) => [
    { create: { _index: STACK_ALERTS_INDEX, _id: alert.uuid } },
    buildAlertDoc(alert),
  ]);
  const seeded = { uuids: alerts.map(({ uuid }) => uuid) };
  // The caller only gets the ids when seeding succeeds, so a partial write is removed here.
  try {
    const { errors, items } = await esClient.bulk({ operations, refresh: 'wait_for' });
    if (errors) {
      const failures = items.flatMap(({ create }) =>
        create?.error ? [`${create._id}: ${create.error.reason}`] : []
      );
      throw new Error(`Failed to seed the entity inventory alerts: ${failures.join('; ')}`);
    }
  } catch (error) {
    await cleanEntityAlerts(esClient, seeded);
    throw error;
  }
  return seeded;
};
