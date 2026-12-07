/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntIoc } from '@kbn/alertzero-common';
import type { HuntForThreatServiceResult } from './types';

interface BuildTier1ResultParams {
  /** Indicators IOC Hunt resolved and queried. */
  iocs?: HuntIoc[];
  /** Technique ids IOC Hunt looked up on alert fields. */
  techniques?: string[];
  /** Documents the search matched. */
  totalHits?: number;
  /** Fields to override on the finished result. */
  overrides?: Partial<HuntForThreatServiceResult>;
}

/**
 * A Tier 1 result whose search counts agree with each other: `searched_ioc_count` follows the
 * resolved indicators, and the status follows the hits. With no indicator and no technique it
 * is the empty `no_searchable_terms` result.
 */
export const buildTier1Result = ({
  iocs = [],
  techniques = [],
  totalHits = 0,
  overrides = {},
}: BuildTier1ResultParams = {}): HuntForThreatServiceResult => {
  const searchedAnything = iocs.length > 0 || techniques.length > 0;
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
    searched_ioc_count: iocs.length,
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
