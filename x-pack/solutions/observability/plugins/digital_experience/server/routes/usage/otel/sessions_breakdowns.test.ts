/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { LOCAL_INDICES } from '../../../../common/indices';
import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../../lib/create_digital_experience_traced_es_client.test_helpers';
import { getSessionsUsage, sessionsBreakdownsQuery } from './sessions_breakdowns';

const HOUR = 60 * 60 * 1000;
const PARAMS = { indices: LOCAL_INDICES, serviceName: 'shop', start: 0, end: 12 * HOUR };

/** A row of the query: its extrapolated count, the crossing sessions' share of it and the recorded one. */
const counts = (
  name: string,
  { scaled, crossing = 0, recorded = scaled }: Record<string, number>
) => ({
  [name]: scaled,
  [`crossing_${name}`]: crossing,
  [`recorded_${name}`]: recorded,
});

const TOTAL = {
  breakdown: 'total',
  name: null,
  recorded_sessions: 500,
  ...counts('page_loads', { scaled: 5000 }),
};

const row = (breakdown: string, name: string, pageLoads: Record<string, number>) => ({
  breakdown,
  name,
  lcp: 1800,
  inp: 120,
  ...counts('page_loads', pageLoads),
  ...counts('js_errors', { scaled: 0 }),
  lcp_samples: 0,
  crossing_lcp_samples: 0,
  inp_samples: 0,
  crossing_inp_samples: 0,
});

const usageOf = async (rows: Array<Record<string, unknown>>) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows));
  return getSessionsUsage(esClient, PARAMS);
};

describe('sessionsBreakdownsQuery', () => {
  it('sums each extrapolated count and the recorded one it is bound by', () => {
    const { query } = sessionsBreakdownsQuery({ ...PARAMS, withSessionTotals: true }).toRequest();

    expect(query).toContain('recorded_page_loads = SUM(page_load_count)');
    expect(query).toContain('recorded_js_errors = SUM(js_error_count)');
    expect(query).toContain('recorded_affected_sessions = COUNT(*) WHERE frustration_count > 0');
  });
});

describe('getSessionsUsage', () => {
  it('bounds a small row by the page loads recorded, not by those extrapolated for sampling', async () => {
    // 6 sessions recorded at a rate of 0.1 count 60, and the one crossing session is 10 of them
    const usage = await usageOf([
      TOTAL,
      row('countries', 'NL', { scaled: 60, crossing: 10, recorded: 6 }),
    ]);

    expect(usage?.segments?.breakdowns.countries).toEqual([
      expect.objectContaining({ name: 'NL', pageLoads: 60 }),
    ]);
  });

  it('leaves the segments out when a large row has too many sessions crossing the edges', async () => {
    const usage = await usageOf([
      TOTAL,
      row('countries', 'NL', { scaled: 600, crossing: 100, recorded: 60 }),
    ]);

    expect(usage?.segments).toBeUndefined();
  });

  it('bounds the regions and the cities apart from the other breakdowns', async () => {
    const usage = await usageOf([
      TOTAL,
      row('browsers', 'Chrome', { scaled: 3000 }),
      row('countries', 'DE', { scaled: 1000 }),
      row('regions', 'Bavaria, DE', { scaled: 600 }),
      // one skewed city: a tenth of its page loads are from the sessions crossing the edges
      row('cities', 'Munich, Bavaria, DE', { scaled: 600, crossing: 60, recorded: 60 }),
    ]);

    const breakdowns = usage?.segments?.breakdowns;
    expect(breakdowns?.browsers).toHaveLength(1);
    expect(breakdowns?.countries).toHaveLength(1);
    expect(breakdowns?.regions).toEqual([expect.objectContaining({ name: 'Bavaria, DE' })]);
    expect(breakdowns?.cities).toEqual([]);
  });

  it('returns empty regions and cities without any', async () => {
    const usage = await usageOf([TOTAL, row('countries', 'NL', { scaled: 600 })]);

    expect(usage?.segments?.breakdowns).toMatchObject({ regions: [], cities: [] });
  });
});
