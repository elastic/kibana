/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import type { IScopedClusterClient } from '@kbn/core/server';
import type { BoostProfile, BoostRule } from '../../common/types';
import { getBoostProfiles, getBoostRules } from './boost_client';
import type { BoostExplanation } from './coverage';
import { getDataStreams } from './data_streams';
// Temporary until Elasticsearch can explain every index and data stream (see `local_explain.ts`).
import { explainTargets, getBoostTargets, resolveIndices } from './local_explain';

export interface BoostCoverage {
  rules: BoostRule[];
  profiles: BoostProfile[];
  explanations: BoostExplanation[];
  dataStreams: estypes.IndicesDataStream[];
}

/** Loads the rules and profiles, with the rules that match each index and data stream by rank. */
export const loadCoverage = async (client: IScopedClusterClient): Promise<BoostCoverage> => {
  const [rules, profiles, indices, dataStreams] = await Promise.all([
    getBoostRules(client.asCurrentUser),
    getBoostProfiles(client.asCurrentUser),
    resolveIndices(client),
    getDataStreams(client),
  ]);
  return {
    rules,
    profiles,
    explanations: explainTargets(rules, profiles, getBoostTargets(indices, dataStreams)),
    dataStreams,
  };
};
