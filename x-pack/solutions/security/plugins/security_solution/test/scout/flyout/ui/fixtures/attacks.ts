/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout-security';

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
