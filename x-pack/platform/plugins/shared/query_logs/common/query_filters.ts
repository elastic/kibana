/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SLOW_QUERY_MS } from './constants';
import type { QuerySourceKind, SummaryRequest } from './types';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
export const RANGES = {
  '1h': { duration: HOUR, intervalMs: MINUTE },
  '24h': { duration: 24 * HOUR, intervalMs: 15 * MINUTE },
  '7d': { duration: 7 * 24 * HOUR, intervalMs: 2 * HOUR },
} satisfies Record<SummaryRequest['range'], { duration: number; intervalMs: number }>;

export const TYPE_FIELD = 'elasticsearch.querylog.type';
export const CLUSTER_UUID_FIELD = 'elasticsearch.cluster.uuid';
export const DURATION_FIELD = 'elasticsearch.querylog.took_millis';
export const SLOW_FILTER = { range: { [DURATION_FIELD]: { gte: SLOW_QUERY_MS } } };
const notAnApiKey = [{ term: { 'auth.type': 'API_KEY' } }, { exists: { field: 'apikey.id' } }];
// Built-in users and _xpack. A keyword substring match is an expensive query, so Fleet package-policy keys stay visible.
export const BACKGROUND_FILTER = {
  bool: {
    filter: [{ terms: { 'user.name': ['kibana_system', 'kibana', 'elastic/kibana', '_xpack'] } }],
    // API key searches can report the key owner's name.
    must_not: notAnApiKey,
  },
};

/** Matches one Sources row: a user without that user's API keys, or one API key and its owner. */
export const getSourceFilter = (
  source: string,
  sourceKind: QuerySourceKind,
  sourceOwner?: string
) =>
  sourceKind === 'user'
    ? { bool: { filter: [{ term: { 'user.name': source } }], must_not: notAnApiKey } }
    : {
        bool: {
          filter: [
            { term: { 'apikey.name': source } },
            ...(sourceOwner ? [{ term: { 'user.name': sourceOwner } }] : []),
          ],
          ...(sourceOwner ? {} : { must_not: [{ exists: { field: 'user.name' } }] }),
        },
      };
const failed = {
  bool: {
    minimum_should_match: 1,
    should: [
      { term: { 'event.outcome': 'failure' } },
      { term: { 'elasticsearch.querylog.cancelled': true } },
    ],
  },
};
const timedOut = { term: { 'elasticsearch.querylog.timed_out': true } };
const partial = {
  bool: {
    minimum_should_match: 1,
    should: [
      { range: { 'elasticsearch.querylog.shards.failed': { gt: 0 } } },
      { range: { 'elasticsearch.querylog.clusters.failed': { gt: 0 } } },
      { range: { 'elasticsearch.querylog.clusters.partial': { gt: 0 } } },
    ],
  },
};
export const PROBLEM_FILTER = {
  bool: { minimum_should_match: 1, should: [failed, timedOut, partial] },
};
export const PROBLEM_FILTERS = { any: PROBLEM_FILTER, failed, timedOut, partial };
