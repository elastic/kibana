/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { FindingRiskRule } from './finding_risk';

/**
 * A feature that wants its rules' findings read as risk inputs. The risk engine asks each registered source,
 * for a space and the request the run acts with, which rules to read: each a rule ID and the time it was
 * created. A source that has nothing to offer in the space, because its own setting is off for instance,
 * returns none. The engine knows nothing else about a source or its rules.
 */
export interface FindingRiskSource {
  getRules: (params: { spaceId: string; request: KibanaRequest }) => Promise<FindingRiskRule[]>;
}

export interface FindingRiskSources {
  register: (source: FindingRiskSource) => void;
  /**
   * Every registered source's rules. A source that throws rejects this, so the run fails. It is not read as a
   * space with no findings, which would remove the findings from every score the run writes.
   */
  getRules: (params: { spaceId: string; request: KibanaRequest }) => Promise<FindingRiskRule[]>;
}

export const createFindingRiskSources = (): FindingRiskSources => {
  const sources: FindingRiskSource[] = [];
  return {
    register: (source) => {
      sources.push(source);
    },
    getRules: async (params) =>
      (await Promise.all(sources.map((source) => source.getRules(params)))).flat(),
  };
};
