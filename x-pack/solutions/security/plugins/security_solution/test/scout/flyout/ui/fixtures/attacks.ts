/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient, KbnClient } from '@kbn/scout-security';
import { INTERNAL_API_HEADERS } from '@kbn/scout-security';

export interface AttackDocument {
  id: string;
  /**
   * The space's attack discovery alerts **alias**, not the concrete `_index` of the hit: the attack
   * flyout cannot fetch an attack by its concrete `.internal.…-000001` backing index (see the
   * share-link test in `attack/main/entry_links.spec.ts`).
   */
  index: string;
  timestamp: string;
  title: string;
}

/**
 * Returns the scheduled attack that `apiServices.attackDiscovery.seedAttackData()` creates in the
 * space: its `_id`, the attack alerts alias, its `@timestamp` and its title. Entry-link tests need them to build
 * the URLs that the share link and legacy links point at.
 */
export const getSeededScheduledAttack = async (
  esClient: EsClient,
  spaceId: string
): Promise<AttackDocument> => {
  const index = `.alerts-security.attack.discovery.alerts-${spaceId}`;
  await esClient.indices.refresh({ index, ignore_unavailable: true });
  const result = await esClient.search({
    index,
    size: 1,
    query: { term: { 'kibana.alert.rule.rule_type_id': 'attack-discovery' } },
    // `fields` returns the same dotted keys whether `_source` is nested or flattened.
    fields: ['@timestamp', 'kibana.alert.attack_discovery.title'],
    _source: false,
  });
  const hit = result.hits.hits[0];
  const timestamp = hit?.fields?.['@timestamp']?.[0];
  const title = hit?.fields?.['kibana.alert.attack_discovery.title']?.[0];
  if (!hit?._id || !timestamp || !title) {
    throw new Error(`No seeded scheduled attack found in space "${spaceId}"`);
  }
  return { id: hit._id, index, timestamp: String(timestamp), title: String(title) };
};

export const ATTACK_TOOLS_HOST_NAME = 'scout-attack-host';
export const ATTACK_TOOLS_USER_NAME = 'scout-attack-user';

const getAttackToolsSourceIndex = (spaceId: string) => `scout-attack-tools-source-${spaceId}`;

/** Maps a concrete `.internal.<alias>-000001` backing index to its alias (see `AttackDocument`). */
const toAttackAlias = (concreteIndex: string): string =>
  concreteIndex.replace(/^\.internal(\..+)-\d{6}$/, '$1');

/**
 * Indexes the source event the attack-tools rule turns into an alert: one event carrying both a
 * host and a user, so the attack's entities tool has one of each to list.
 */
export const createAttackToolsSource = async (
  esClient: EsClient,
  spaceId: string
): Promise<{ sourceIndex: string }> => {
  const sourceIndex = getAttackToolsSourceIndex(spaceId);
  await esClient.indices.delete({ index: sourceIndex, ignore_unavailable: true });
  await esClient.index({
    index: sourceIndex,
    document: {
      '@timestamp': new Date().toISOString(),
      host: { name: ATTACK_TOOLS_HOST_NAME },
      user: { name: ATTACK_TOOLS_USER_NAME },
      event: { kind: 'event' },
    },
    refresh: true,
  });
  return { sourceIndex };
};

export const cleanupAttackToolsSource = async (esClient: EsClient, spaceId: string) => {
  await esClient.indices.delete({
    index: getAttackToolsSourceIndex(spaceId),
    ignore_unavailable: true,
  });
};

/**
 * Creates an attack whose `alertIds` are the real alerts `ruleName` raised in the space, through the
 * Elastic Assistant data generator (no LLM connector needed). Unlike
 * `apiServices.attackDiscovery.seedAttackData()`, whose attacks point at synthetic alert ids, the
 * attack flyout's correlations and entities tools can resolve these alerts.
 */
export const createAttackForRuleAlerts = async ({
  esClient,
  kbnClient,
  spaceId,
  ruleName,
  title,
}: {
  esClient: EsClient;
  kbnClient: KbnClient;
  spaceId: string;
  ruleName: string;
  title: string;
}): Promise<AttackDocument & { alertIds: string[] }> => {
  const alertsIndex = `.alerts-security.alerts-${spaceId}`;
  await esClient.indices.refresh({ index: alertsIndex });
  const alerts = await esClient.search({
    index: alertsIndex,
    size: 100,
    query: { term: { 'kibana.alert.rule.name': ruleName } },
    _source: false,
  });
  const alertIds = alerts.hits.hits.map(({ _id }) => _id).filter((id): id is string => !!id);
  if (alertIds.length === 0) {
    throw new Error(`No alerts found for rule "${ruleName}" in space "${spaceId}"`);
  }

  const timestamp = new Date().toISOString();
  await kbnClient.request({
    method: 'POST',
    path: `/s/${spaceId}/internal/elastic_assistant/data_generator/attack_discoveries/_create`,
    headers: { 'kbn-xsrf': 'true', ...INTERNAL_API_HEADERS },
    body: {
      alertsContextCount: alertIds.length,
      anonymizedAlerts: [],
      apiConfig: { connectorId: 'none', actionTypeId: 'none', model: 'none' },
      attackDiscoveries: [
        {
          alertIds,
          detailsMarkdown: 'Created by the Scout attack flyout tools specs.',
          entitySummaryMarkdown: `${ATTACK_TOOLS_HOST_NAME} and ${ATTACK_TOOLS_USER_NAME}`,
          mitreAttackTactics: ['Execution'],
          summaryMarkdown: 'Attack over real alerts',
          title,
          timestamp,
        },
      ],
      connectorName: 'Synthetic (Scout attack flyout tools)',
      enableFieldRendering: true,
      generationUuid: `scout-attack-tools-${spaceId}-${Date.now()}`,
      withReplacements: false,
    },
  });

  const attackIndices = [
    `.alerts-security.attack.discovery.alerts-${spaceId}`,
    `.adhoc.alerts-security.attack.discovery.alerts-${spaceId}`,
  ];
  await esClient.indices.refresh({ index: attackIndices, ignore_unavailable: true });
  const result = await esClient.search({
    index: attackIndices,
    ignore_unavailable: true,
    size: 1,
    // `title` is a `text` field.
    query: { match_phrase: { 'kibana.alert.attack_discovery.title': title } },
    fields: ['@timestamp'],
    _source: false,
  });
  const hit = result.hits.hits[0];
  if (!hit?._id) {
    throw new Error(`Attack "${title}" was not created in space "${spaceId}"`);
  }

  // Link the alerts back to the attack, as a scheduled or ad hoc run does through
  // `updateAlertsWithAttackIds`. The data generator skips this step, and without it the document
  // flyout lists no related attacks.
  await esClient.updateByQuery({
    index: alertsIndex,
    conflicts: 'proceed',
    refresh: true,
    query: { ids: { values: alertIds } },
    script: {
      lang: 'painless',
      source: "ctx._source['kibana.alert.attack_ids'] = params.attackIds",
      params: { attackIds: [hit._id] },
    },
  });

  return {
    id: hit._id,
    index: toAttackAlias(hit._index),
    timestamp: String(hit.fields?.['@timestamp']?.[0] ?? timestamp),
    title,
    alertIds,
  };
};

/** Deletes the attacks built over `alertIds` by `createAttackForRuleAlerts`. */
export const deleteAttacksForAlerts = async (
  esClient: EsClient,
  spaceId: string,
  alertIds: string[]
) => {
  await esClient.deleteByQuery({
    index: [
      `.alerts-security.attack.discovery.alerts-${spaceId}`,
      `.adhoc.alerts-security.attack.discovery.alerts-${spaceId}`,
    ],
    ignore_unavailable: true,
    query: { terms: { 'kibana.alert.attack_discovery.alert_ids': alertIds } },
    conflicts: 'proceed',
    refresh: true,
  });
};
