/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { getRemoteSummariesSpan, withRemoteSummaries } from './remote_summaries_span';

const logger = loggingSystemMock.createLogger();

const bucket = (key: string, from: number | null, until: number | null) => ({
  key,
  from: { value: from },
  until: { value: until },
});

const spanOf = async (buckets: Array<ReturnType<typeof bucket>>) => {
  const esClient = elasticsearchServiceMock.createElasticsearchClient();
  esClient.search.mockResolvedValue({ aggregations: { indices: { buckets } } } as never);
  return { span: await getRemoteSummariesSpan(esClient, 'sessions,*:sessions', logger), esClient };
};

describe('getRemoteSummariesSpan', () => {
  it('reads the earliest and latest summarized session of each index, without hits', async () => {
    const { esClient } = await spanOf([]);

    expect(esClient.search).toHaveBeenCalledWith(
      expect.objectContaining({
        index: 'sessions,*:sessions',
        size: 0,
        aggs: {
          indices: {
            terms: { field: '_index', size: 1000 },
            aggs: {
              from: { min: { field: 'start_time' } },
              until: { max: { field: 'start_time' } },
            },
          },
        },
      })
    );
  });

  it("spans what every remote holds: the latest start and the earliest stop, leaving this cluster's indices out", async () => {
    const { span } = await spanOf([
      bucket('sessions-1', 0, 100),
      // A remote's weekly indices together hold 10 to 90.
      bucket('eu-west:sessions-1', 10, 50),
      bucket('eu-west:sessions-2', 40, 90),
      // Another remote started later, and stops later.
      bucket('us-east:sessions-2', 30, 95),
    ]);

    expect(span).toEqual({ from: 30, until: 90 });
  });

  it('is undefined without remote summaries, which leave the score to this cluster', async () => {
    expect((await spanOf([bucket('sessions-1', 0, 100)])).span).toBeUndefined();
    expect((await spanOf([bucket('eu-west:sessions-1', null, null)])).span).toBeUndefined();
  });

  it('is null, so no score, when the remote summaries cannot be read', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.search.mockRejectedValue(new Error('boom'));

    expect(await getRemoteSummariesSpan(esClient, 'sessions', logger)).toBeNull();
    expect(logger.warn).toHaveBeenCalled();
  });
});

describe('withRemoteSummaries', () => {
  const reach = { until: 100, lagThresholdMs: 1, from: 0, summarizedFrom: 5 };

  it("narrows this cluster's reach to what the remotes hold", () => {
    expect(withRemoteSummaries(reach, { from: 30, until: 90 })).toEqual({
      ...reach,
      from: 30,
      summarizedFrom: 30,
      until: 90,
    });
  });

  it("keeps this cluster's reach without remote summaries", () => {
    expect(withRemoteSummaries(reach, undefined)).toBe(reach);
  });

  it('has no reach when either side is unknown', () => {
    expect(withRemoteSummaries(reach, null)).toBeNull();
    expect(withRemoteSummaries(null, { from: 30, until: 90 })).toBeNull();
  });
});
