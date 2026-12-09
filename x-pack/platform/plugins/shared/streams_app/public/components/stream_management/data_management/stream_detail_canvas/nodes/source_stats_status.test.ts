/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EMPTY_SOURCE_REQUESTS,
  EMPTY_SOURCE_STATS,
} from '../../../../../services/unit_stats_client/map_stats_response';
import type { SourceStatsView } from '../../../../../services/unit_stats_client/types';
import type { StatsEntry } from '../../../../unit_stats/state_management/types';
import {
  getSourceFlowStatus,
  SOURCE_TYPES_WITH_STATS,
  type SourceFlowStatus,
} from './source_stats_status';

const statsWithRate = (acceptedRate: number | null): SourceStatsView => ({
  ...EMPTY_SOURCE_STATS,
  acceptedRate,
});

describe('getSourceFlowStatus', () => {
  it.each<[string, StatsEntry<SourceStatsView> | undefined, SourceFlowStatus]>([
    ['no entry yet shows no status', undefined, 'unknown'],
    ['a request in flight shows no status', { status: 'loading' }, 'unknown'],
    [
      'an error shows no status, so a failure never claims the source is waiting',
      { status: 'error', error: { code: 'unavailable', reason: 'Elasticsearch is unavailable' } },
      'unknown',
    ],
    [
      'a result with no data is waiting',
      { status: 'noData', stats: statsWithRate(null) },
      'waiting',
    ],
    ['an accepted rate above 0 is live', { status: 'ready', stats: statsWithRate(3700) }, 'live'],
    ['a tiny rate is live', { status: 'ready', stats: statsWithRate(0.004) }, 'live'],
    [
      'a rate of exactly 0, with no failed request, is waiting',
      { status: 'ready', stats: statsWithRate(0) },
      'waiting',
    ],
    ['a stale value keeps live', { status: 'stale', stats: statsWithRate(3700) }, 'live'],
    ['a stale value keeps waiting', { status: 'stale', stats: statsWithRate(0) }, 'waiting'],
    ['a stale entry without values shows no status', { status: 'stale' }, 'unknown'],
    [
      'a partial result, neither live nor rejecting, shows no status',
      {
        status: 'ready',
        stats: statsWithRate(0),
        error: { code: 'unavailable', reason: 'Elasticsearch is unavailable' },
      },
      'unknown',
    ],
  ])('%s', (_description, entry, expected) => {
    expect(getSourceFlowStatus(entry)).toBe(expected);
  });
});

const refused = { rate: 0.5, unit: '{request}', percentage: 100 };
const REFUSING: SourceStatsView['requests'] = {
  rate: 0.5,
  failed: {
    ...EMPTY_SOURCE_REQUESTS.failed,
    total: refused,
    authentication: refused,
    breakdown: [{ statusCode: 401, ...refused }],
  },
};

describe('a source whose requests fail', () => {
  it.each([null, 0])(
    'is rejecting when it accepts no item (%s) and its requests fail',
    (acceptedRate) => {
      expect(
        getSourceFlowStatus({ status: 'ready', stats: { acceptedRate, requests: REFUSING } })
      ).toBe('rejecting');
      expect(
        getSourceFlowStatus({ status: 'stale', stats: { acceptedRate, requests: REFUSING } })
      ).toBe('rejecting');
    }
  );

  it('stays live while it accepts items, even with failed requests', () => {
    expect(
      getSourceFlowStatus({ status: 'ready', stats: { acceptedRate: 4, requests: REFUSING } })
    ).toBe('live');
  });

  it('is waiting, not rejecting, when it accepts no item and its requests are only throttled', () => {
    const throttled = { rate: 0.5, unit: '{request}', percentage: 100 };
    const requests: SourceStatsView['requests'] = {
      rate: 0.5,
      failed: {
        ...EMPTY_SOURCE_REQUESTS.failed,
        total: throttled,
        throttled,
        breakdown: [{ statusCode: 429, ...throttled }],
      },
    };

    expect(getSourceFlowStatus({ status: 'ready', stats: { acceptedRate: 0, requests } })).toBe(
      'waiting'
    );
  });
});

describe('SOURCE_TYPES_WITH_STATS', () => {
  it('holds the managed source types, and not the direct ones', () => {
    expect([...SOURCE_TYPES_WITH_STATS].sort()).toEqual([
      'async_bulk',
      'otlp',
      'prometheus_remote_write',
    ]);
  });
});
