/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ElasticsearchClient } from '@kbn/core/server';
import type { BoostProfile } from '../../common/types';
import type { BoostExplanation } from './coverage';

interface ExplainEntry {
  boost_profile?: string;
  matches?: Array<{ name: string }>;
  data_stream?: string;
}

export const explainBoost = (client: ElasticsearchClient) =>
  client.transport.request<Record<string, ExplainEntry>>({
    method: 'GET',
    path: '/_boost/explain',
  });

const isBackingOrFailureIndex = (name: string, { data_stream: dataStream }: ExplainEntry) =>
  dataStream !== undefined && dataStream !== name;

// Explain doesn't say whether an entry is an index or a data stream, so the profile's type tells.
export const toExplanations = (
  response: Record<string, ExplainEntry>,
  profiles: BoostProfile[]
): BoostExplanation[] => {
  const profileTypes = new Map(profiles.map(({ name, type }) => [name, type]));
  return Object.entries(response).flatMap(([name, entry]): BoostExplanation[] => {
    const type = entry.boost_profile && profileTypes.get(entry.boost_profile);
    if (!type || isBackingOrFailureIndex(name, entry)) {
      return [];
    }
    return [{ name, type, matchedRuleNames: (entry.matches ?? []).map((rule) => rule.name) }];
  });
};
