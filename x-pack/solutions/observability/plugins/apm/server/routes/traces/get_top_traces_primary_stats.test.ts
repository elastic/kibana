/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { APMEventClient } from '../../lib/helpers/create_es_client/create_apm_event_client';
import type { RandomSampler } from '../../lib/helpers/get_random_sampler';
import { getTopTracesPrimaryStats } from './get_top_traces_primary_stats';
import { HDR_SIGNIFICANT_DIGITS } from './get_traces_latency_map';

const start = Date.parse('2026-10-26T10:00:00.000Z');
const end = Date.parse('2026-10-26T10:15:00.000Z');
const randomSampler = { probability: 1, seed: 0 } as unknown as RandomSampler;

const createClient = (fieldTypes: string[]) => {
  const search = jest.fn().mockImplementation((operationName: string) =>
    Promise.resolve({
      aggregations:
        operationName === 'get_transaction_group_duration_bounds'
          ? { min: { value: 1_000 }, max: { value: 9_000 } }
          : { sample: { transaction_groups: { buckets: [] } } },
    })
  );
  const fieldCaps = jest.fn().mockResolvedValue({
    fields: {
      'transaction.duration.histogram': Object.fromEntries(
        fieldTypes.map((type) => [type, { type }])
      ),
    },
  });
  return { search, fieldCaps, apmEventClient: { search, fieldCaps } as unknown as APMEventClient };
};

const getGroupsRequest = (search: jest.Mock) =>
  search.mock.calls.find(([name]) => name === 'get_transaction_group_stats')?.[1];

describe('getTopTracesPrimaryStats with a duration selection', () => {
  const params = {
    environment: 'production',
    kuery: '',
    start,
    end,
    randomSampler,
    searchAggregatedTransactions: true,
    selection: { minDuration: 2_000, maxDuration: 8_000 },
  };

  it('ranks the duration histogram with HDR when it is a classic histogram', async () => {
    const { search, apmEventClient } = createClient(['histogram']);
    await getTopTracesPrimaryStats({ ...params, apmEventClient });

    const { aggs } = getGroupsRequest(search);
    expect(aggs.sample.aggs.transaction_groups.aggs.duration_ranks.percentile_ranks.hdr).toEqual({
      number_of_significant_value_digits: HDR_SIGNIFICANT_DIGITS,
    });
  });

  it('leaves HDR out when any index maps the duration histogram as exponential_histogram', async () => {
    const { search, apmEventClient } = createClient(['histogram', 'exponential_histogram']);
    await getTopTracesPrimaryStats({ ...params, apmEventClient });

    const { aggs } = getGroupsRequest(search);
    const ranks = aggs.sample.aggs.transaction_groups.aggs.duration_ranks.percentile_ranks;
    expect(ranks).not.toHaveProperty('hdr');
    expect(ranks.field).toBe('transaction.duration.histogram');
  });

  it('does not check the mapping without a selection', async () => {
    const { fieldCaps, apmEventClient } = createClient(['histogram']);
    await getTopTracesPrimaryStats({ ...params, selection: undefined, apmEventClient });
    expect(fieldCaps).not.toHaveBeenCalled();
  });
});
