/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createTracedEsClientMock,
  esqlResponse,
} from '../../lib/create_digital_experience_traced_es_client.test_helpers';
import { LOCAL_INDICES } from '../../../common/indices';
import { getMobileRendering } from './get_mobile_rendering';

const HOUR = 60 * 60 * 1000;
const START = 40 * 24 * HOUR;
const END = START + 3 * HOUR;

const setup = ({
  rows = [],
  buckets = [],
}: {
  rows?: Array<Record<string, unknown>>;
  buckets?: number[];
}) => {
  const { client, esClient } = createTracedEsClientMock();
  client.esql.query.mockResolvedValue(esqlResponse(rows) as never);
  client.search.mockResolvedValue({
    aggregations: { buckets: { buckets: buckets.map((key) => ({ key, doc_count: 0 })) } },
  } as never);
  const run = () =>
    getMobileRendering({
      esClient,
      indices: LOCAL_INDICES,
      filters: { serviceName: 'shop-mobile' },
      start: START,
      end: END,
      environment: 'production',
      timeZone: 'UTC',
    });
  return { client, run };
};

describe('getMobileRendering', () => {
  it('has no points without frame data, and answers without the empty buckets', async () => {
    const { client, run } = setup({ buckets: [START, START + HOUR] });

    expect(await run()).toMatchObject({ points: [] });
    client.search.mockRejectedValue(new Error('search timed out'));
    await expect(run()).resolves.toMatchObject({ points: [] });
  });

  it('fills the buckets without frame data, so the charts leave a gap', async () => {
    const { run } = setup({
      rows: [
        {
          bucket: new Date(START).toISOString(),
          visits: 10,
          frozen_visits: 2,
          slow_frames: 30,
          total_frames: 1000,
        },
      ],
      buckets: [START, START + HOUR],
    });

    expect((await run()).points).toEqual([
      { timestamp: START, visits: 10, frozenVisitRate: 0.2, slowFrameRate: 0.03 },
      { timestamp: START + HOUR, visits: 0, frozenVisitRate: null, slowFrameRate: null },
    ]);
  });
});
