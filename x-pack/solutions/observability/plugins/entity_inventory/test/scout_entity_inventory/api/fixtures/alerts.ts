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

export interface PlannedAlert {
  uuid: string;
  status: 'active' | 'recovered';
  spaceId: string;
  /** Written only when set, so an alert without it has no `kibana.alert.maintenance_window_ids`. */
  maintenanceWindowIds?: string[];
}

/** The alerts one run will write, planned before any write so its cleanup always has their ids. */
export interface PlannedEntityAlerts {
  uuids: string[];
  alerts: PlannedAlert[];
}

/**
 * Plans alerts grouped by the cluster, namespace and name of the archive's
 * `scout-cluster/checkout/cart-api` deployment,
 * with ids unique to this run. The test space gets three active alerts and one recovered alert. Of
 * the active ones, one has no maintenance window field, one has an empty list and one is in a
 * maintenance window, so it counts 3 active and 1 in maintenance there. The default space is the
 * control: it gets three active alerts and none in a maintenance window, so a route that ignored the
 * request's space would read a different maintained count.
 */
export const planEntityAlerts = (testSpaceId: string): PlannedEntityAlerts => {
  const runId = `entity-inventory-scout-${randomUUID()}`;
  const alerts: PlannedAlert[] = [
    { uuid: `${runId}-test-space-active`, status: 'active', spaceId: testSpaceId },
    {
      uuid: `${runId}-test-space-active-no-window`,
      status: 'active',
      spaceId: testSpaceId,
      maintenanceWindowIds: [],
    },
    {
      uuid: `${runId}-test-space-active-in-window`,
      status: 'active',
      spaceId: testSpaceId,
      maintenanceWindowIds: [`${runId}-maintenance-window`],
    },
    { uuid: `${runId}-test-space-recovered`, status: 'recovered', spaceId: testSpaceId },
    { uuid: `${runId}-default-active-1`, status: 'active', spaceId: DEFAULT_SPACE_ID },
    { uuid: `${runId}-default-active-2`, status: 'active', spaceId: DEFAULT_SPACE_ID },
    { uuid: `${runId}-default-active-3`, status: 'active', spaceId: DEFAULT_SPACE_ID },
  ];
  return { uuids: alerts.map(({ uuid }) => uuid), alerts };
};

const buildAlertDoc = ({ uuid, status, spaceId, maintenanceWindowIds }: PlannedAlert) => ({
  '@timestamp': ALERT_TIMESTAMP,
  'event.action': status === 'active' ? 'active' : 'close',
  'event.kind': 'signal',
  'kibana.alert.status': status,
  'kibana.alert.workflow_status': 'open',
  'kibana.alert.instance.id': 'scout-cluster,checkout,cart-api',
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
    orchestrator: { cluster: { name: 'scout-cluster' } },
    kubernetes: { namespace: 'checkout', deployment: { name: 'cart-api' } },
  },
  'kibana.space_ids': [spaceId],
  'kibana.version': '8.0.0',
  ...(maintenanceWindowIds ? { 'kibana.alert.maintenance_window_ids': maintenanceWindowIds } : {}),
});

/** Removes the alerts a run planned, by their ids, whether or not they were all written. */
export const cleanEntityAlerts = async (
  esClient: EsClient,
  { uuids }: PlannedEntityAlerts
): Promise<void> => {
  await esClient.deleteByQuery({
    index: '.alerts-stack.*',
    query: { terms: { 'kibana.alert.uuid': uuids } },
    conflicts: 'proceed',
    refresh: true,
    ignore_unavailable: true,
  });
};

/** Writes the planned alerts once the alerts target exists. */
export const seedEntityAlerts = async (
  esClient: EsClient,
  { alerts }: PlannedEntityAlerts
): Promise<void> => {
  await expect
    .poll(() => esClient.indices.exists({ index: STACK_ALERTS_INDEX }), {
      timeout: ALERTS_TARGET_TIMEOUT_MS,
      message: `${STACK_ALERTS_INDEX} was not created`,
    })
    .toBe(true);

  // `create` rather than `index`: on serverless the target is a data stream, which only accepts
  // `create` write operations.
  const operations = alerts.flatMap((alert) => [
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
