/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIoc } from '@kbn/alertzero-common';
import type { HuntForThreatServiceResult } from './types';

interface BuildTier1ResultParams {
  /** Indicators on the result (`resolved_iocs`). Not assumed searched. */
  iocs?: HuntIoc[];
  /**
   * How many indicators IOC Hunt actually queried. Defaults to 0 so an unsearchable
   * hash on `iocs` cannot accidentally count as an environment search.
   */
  searchedIocCount?: number;
  /** Technique ids IOC Hunt looked up on alert fields. */
  techniques?: string[];
  /** Documents the search matched. */
  totalHits?: number;
  /** Fields to override on the finished result. */
  overrides?: Partial<HuntForThreatServiceResult>;
}

/**
 * A Tier 1 result whose search counts agree with each other: `searched_ioc_count` is only
 * non-zero when the caller says so, and the status follows the hits. With no indicator and
 * no technique it is the empty `no_searchable_terms` result.
 */
export const buildTier1Result = ({
  iocs = [],
  searchedIocCount = 0,
  techniques = [],
  totalHits = 0,
  overrides = {},
}: BuildTier1ResultParams = {}): HuntForThreatServiceResult => {
  const searchedAnything = searchedIocCount > 0 || techniques.length > 0;
  const status = !searchedAnything
    ? 'no_searchable_terms'
    : totalHits > 0
      ? 'environment_hits_found'
      : 'no_environment_hits';
  return {
    status,
    has_confirmed_hit: totalHits > 0,
    searched_iocs: iocs.length,
    searched_techniques: techniques.length,
    searched_ioc_count: searchedIocCount,
    resolved_iocs: iocs,
    resolved_techniques: techniques,
    time_range: { from: 'now-24h', to: 'now' },
    counts: { total_hits: totalHits, returned_hits: 0, affected_hosts: 0, affected_users: 0 },
    hits: [],
    affected_assets: { hosts: [], users: [], services: [] },
    per_index: [],
    ...overrides,
  };
};
