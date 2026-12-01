/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-oblt';

/**
 * The stack alerts-as-data write target Kibana provisions at boot: an alias over a concrete index on
 * stateful, a data stream on serverless. Its mapping keeps `kibana.alert.grouping.*` strings as
 * keywords, as a real stack rule writes them.
 */
const STACK_ALERTS_INDEX = '.alerts-stack.alerts-default';

const ALERT_TIMESTAMP = '2026-11-01T10:00:00.000Z';

interface SeededAlert {
  uuid: string;
  status: 'active' | 'recovered';
  spaceIds: string[];
}

/**
 * Alerts grouped by the namespace and name of the archive's `checkout/cart-api` deployment: one
 * active in the default space, one recovered and one active in another space. Only the first one
 * counts for that deployment in the default space.
 */
const SEEDED_ALERTS: SeededAlert[] = [
  { uuid: 'entity-inventory-scout-active-default', status: 'active', spaceIds: ['default'] },
  { uuid: 'entity-inventory-scout-recovered-default', status: 'recovered', spaceIds: ['default'] },
  {
    uuid: 'entity-inventory-scout-active-other-space',
    status: 'active',
    spaceIds: ['other-space'],
  },
];

const SEEDED_ALERT_UUIDS = SEEDED_ALERTS.map(({ uuid }) => uuid);

const buildAlertDoc = ({ uuid, status, spaceIds }: SeededAlert) => ({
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
  'kibana.space_ids': spaceIds,
  'kibana.version': '8.0.0',
});

/** Removes the seeded alerts, wherever a previous run left them. */
export const cleanEntityAlerts = async (esClient: EsClient): Promise<void> => {
  await esClient.deleteByQuery({
    index: '.alerts-stack.*',
    query: { terms: { 'kibana.alert.uuid': SEEDED_ALERT_UUIDS } },
    conflicts: 'proceed',
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Writes the seeded alerts, replacing any a previous run left behind. */
export const seedEntityAlerts = async (esClient: EsClient): Promise<void> => {
  await cleanEntityAlerts(esClient);
  // `create` rather than `index`: on serverless the target is a data stream, which only accepts
  // `create` write operations.
  const operations = SEEDED_ALERTS.flatMap((alert) => [
    { create: { _index: STACK_ALERTS_INDEX, _id: alert.uuid } },
    buildAlertDoc(alert),
  ]);
  const { errors, items } = await esClient.bulk({ operations, refresh: 'wait_for' });
  if (errors) {
    const failures = items.flatMap(({ create }) =>
      create?.error ? [`${create._id}: ${create.error.reason}`] : []
    );
    throw new Error(`Failed to seed the entity inventory alerts: ${failures.join('; ')}`);
  }
};
