/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';

export const RULE_NAME_ALERTS_INDEX = '.alerts-observability.apm.alerts-rule-names';

/** A wildcard query for `foo bar*` must match these alerts, and no other. */
export const FOO_BAR_ALERT_IDS = ['foo-bar-one', 'foo-bar-two'];

const RULE_NAMES_BY_ALERT_ID: Record<string, string> = {
  'foo-bar-one': 'foo bar one',
  'foo-bar-two': 'foo bar two',
  'foo-baz': 'foo baz',
  'bar-none': 'bar none',
  foo: 'foo',
};

/** Indexes alerts in the default space whose rule name is a keyword, as it is in the alert indices that Kibana creates. */
export const createRuleNameAlerts = async (esClient: Client): Promise<void> => {
  await esClient.indices.create({
    index: RULE_NAME_ALERTS_INDEX,
    mappings: {
      properties: {
        '@timestamp': { type: 'date' },
        'kibana.alert.rule.name': { type: 'keyword' },
        'kibana.alert.rule.rule_type_id': { type: 'keyword' },
        'kibana.alert.rule.consumer': { type: 'keyword' },
        'kibana.alert.workflow_status': { type: 'keyword' },
        'kibana.alert.workflow_tags': { type: 'keyword' },
        'kibana.space_ids': { type: 'keyword' },
      },
    },
  });

  await esClient.bulk({
    refresh: true,
    operations: Object.entries(RULE_NAMES_BY_ALERT_ID).flatMap(([id, ruleName]) => [
      { index: { _index: RULE_NAME_ALERTS_INDEX, _id: id } },
      {
        '@timestamp': '2020-12-16T15:16:18.570Z',
        'event.kind': 'signal',
        'kibana.alert.rule.name': ruleName,
        'kibana.alert.rule.rule_type_id': 'apm.error_rate',
        'kibana.alert.rule.consumer': 'apm',
        'kibana.alert.workflow_status': 'open',
        'kibana.space_ids': ['default'],
      },
    ]),
  });
};

export const deleteRuleNameAlerts = async (esClient: Client): Promise<void> => {
  await esClient.indices.delete({ index: RULE_NAME_ALERTS_INDEX, ignore_unavailable: true });
};

/** Returns the ids of the alerts whose field holds the value, in a stable order. */
export const findRuleNameAlertIds = async (
  esClient: Client,
  field: string,
  value: string
): Promise<string[]> => {
  // The bulk update of the workflow status does not refresh the index.
  await esClient.indices.refresh({ index: RULE_NAME_ALERTS_INDEX });
  const { hits } = await esClient.search({
    index: RULE_NAME_ALERTS_INDEX,
    query: { term: { [field]: value } },
    _source: false,
    size: Object.keys(RULE_NAMES_BY_ALERT_ID).length,
  });

  return hits.hits.flatMap(({ _id }) => _id ?? []).sort();
};
