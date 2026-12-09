/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { set } from '@kbn/safer-lodash-set';
import type { EsClient } from '@kbn/scout-security';

/** The alias the workflow reads, and the backing index to create when the alias is missing. */
export const ALERTS_ALIAS = '.alerts-security.alerts-default';
const ALERTS_BACKING_INDEX = '.internal.alerts-security.alerts-default-000001';

export interface AlertSpec {
  /** Stable name inside a scenario. The alert id is `<scenario id>.<key>`. */
  key: string;
  /** Tags that the alert already has before the run, for example a tag of an earlier analysis. */
  workflowTags?: string[];
}

export interface SeededAlert {
  id: string;
  key: string;
  /** The backing index the alert was written to. The alias can point past the first generation. */
  index: string;
  /** The alert as a workflow caller (the Worker) passes it in `alerts`. */
  callerAlert: Record<string, unknown>;
}

const RULE_UUID_SUFFIX = 'rule';

/**
 * The rule the alerts of one scenario come from. The Worker path accepts alerts of one rule only,
 * and the rule-scoped enrichment queries filter on it, so each scenario gets its own.
 */
export const ruleIdOf = (scenarioId: string): string => `${scenarioId}.${RULE_UUID_SUFFIX}`;

/** Makes sure the alerts alias has its real backing index, as the rule registry would. */
export const ensureAlertsIndex = async (esClient: EsClient): Promise<void> => {
  if (await esClient.indices.existsAlias({ name: ALERTS_ALIAS })) {
    return;
  }
  await esClient.indices.create({
    index: ALERTS_BACKING_INDEX,
    aliases: { [ALERTS_ALIAS]: { is_write_index: true } },
  });
};

const buildDocument = ({
  id,
  ruleId,
  timestamp,
  workflowTags,
}: {
  id: string;
  ruleId: string;
  timestamp: string;
  workflowTags: string[];
}): Record<string, unknown> => ({
  '@timestamp': timestamp,
  'kibana.alert.uuid': id,
  'kibana.alert.workflow_status': 'open',
  'kibana.alert.status': 'active',
  'kibana.alert.severity': 'low',
  'kibana.alert.risk_score': 21,
  'kibana.alert.reason': 'Contract rule triggered',
  'kibana.alert.rule.uuid': ruleId,
  'kibana.alert.rule.rule_id': ruleId,
  'kibana.alert.rule.name': 'Contract rule',
  'kibana.alert.rule.description': 'A rule that the alert analysis contract tests use.',
  'kibana.alert.rule.category': 'Custom Query Rule',
  'kibana.alert.rule.type': 'query',
  'kibana.alert.rule.consumer': 'siem',
  'kibana.alert.rule.producer': 'siem',
  'kibana.alert.rule.rule_type_id': 'siem.queryRule',
  'kibana.alert.rule.severity': 'low',
  'kibana.alert.rule.risk_score': 21,
  'kibana.alert.workflow_tags': workflowTags,
  'event.kind': 'signal',
  'event.category': ['process'],
  'event.type': ['start'],
  'host.name': `host-${id}`,
  'user.name': 'contract-user',
  'process.name': 'contract.exe',
  'process.command_line': 'contract.exe --run',
});

/**
 * The alert as a workflow caller (the Worker) passes it in `alerts`: the whole indexed document
 * with nested fields (`kibana.alert.workflow_tags`, `host.name`), which the workflow reads inline.
 */
const toCallerAlert = ({
  id,
  index,
  document,
}: {
  id: string;
  index: string;
  document: Record<string, unknown>;
}): Record<string, unknown> =>
  Object.entries(document).reduce<Record<string, unknown>>(
    (nested, [field, value]) => set(nested, field, value),
    { _id: id, _index: index }
  );

/** Writes the alerts of one scenario into the alerts index and returns them with their ids. */
export const seedAlerts = async ({
  esClient,
  scenarioId,
  alerts,
}: {
  esClient: EsClient;
  scenarioId: string;
  alerts: AlertSpec[];
}): Promise<SeededAlert[]> => {
  await ensureAlertsIndex(esClient);
  const ruleId = ruleIdOf(scenarioId);
  const timestamp = new Date(Date.now() - 60_000).toISOString();
  const documents = alerts.map(({ key, workflowTags = [] }) => {
    const id = `${scenarioId}.${key}`;
    return { id, key, document: buildDocument({ id, ruleId, timestamp, workflowTags }) };
  });

  const response = await esClient.bulk({
    refresh: 'wait_for',
    operations: documents.flatMap(({ id, document }) => [
      { index: { _index: ALERTS_ALIAS, _id: id } },
      document,
    ]),
  });
  if (response.errors) {
    throw new Error(`Seeding the alerts failed: ${JSON.stringify(response.items)}`);
  }

  // The alias resolves to its write index, so ask the response where each alert went.
  return documents.map(({ id, key, document }, position) => {
    const index = response.items[position].index?._index;
    if (!index) {
      throw new Error(`Seeding the alert ${id} did not report the index it was written to`);
    }
    return { id, key, index, callerAlert: toCallerAlert({ id, index, document }) };
  });
};

export const deleteAlerts = async (esClient: EsClient, ids: string[]): Promise<void> => {
  await esClient.deleteByQuery({
    index: ALERTS_ALIAS,
    query: { ids: { values: ids } },
    refresh: true,
    conflicts: 'proceed',
  });
};
