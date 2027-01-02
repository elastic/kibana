/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MlApi } from '../application/services/ml_api_service';
import { getAnomalyBucketSeconds, loadAnomalyRanges } from './load_anomaly_ranges';

const HOUR_MS = 3600 * 1000;
const timeRange = { from: 0, to: 24 * HOUR_MS };

describe('getAnomalyBucketSeconds', () => {
  it('fits the buckets to the chart width', () => {
    // 24 hours over a chart with room for 100 buckets, rounded up to the 15m bucket span
    expect(getAnomalyBucketSeconds({ timeRange, chartWidth: 800, bucketSpansSeconds: [900] })).toBe(
      900
    );
  });

  it('is a multiple of the longest bucket span', () => {
    expect(
      getAnomalyBucketSeconds({ timeRange, chartWidth: 80, bucketSpansSeconds: [600, 900] })
    ).toBe(9000);
  });
});

describe('loadAnomalyRanges', () => {
  const job = (jobId: string, bucketSpan: string) => ({
    job_id: jobId,
    analysis_config: { bucket_span: bucketSpan },
  });
  const createMlApi = (overallBuckets: unknown[] = [], jobs: unknown[] = [job('mine', '15m')]) =>
    ({
      jobs: { jobs: jest.fn().mockResolvedValue(jobs) },
      overallBuckets: jest.fn().mockResolvedValue({ overall_buckets: overallBuckets }),
    }) as unknown as jest.Mocked<MlApi>;

  it('returns no ranges, without loading scores, when the job is not among those found', async () => {
    const mlApi = createMlApi([], [job('other', '15m')]);
    expect(await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange })).toEqual([]);
    expect(mlApi.overallBuckets).not.toHaveBeenCalled();
  });

  it('returns no ranges, without loading scores, when the job has been deleted', async () => {
    const mlApi = createMlApi();
    (mlApi.jobs.jobs as jest.Mock).mockRejectedValue({
      body: { statusCode: 404, message: 'No known job' },
    });
    expect(await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange })).toEqual([]);
    expect(mlApi.overallBuckets).not.toHaveBeenCalled();
  });

  it('fails when the job could not be loaded for another reason', async () => {
    const mlApi = createMlApi();
    (mlApi.jobs.jobs as jest.Mock).mockRejectedValue(new Error('boom'));
    await expect(loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange })).rejects.toThrow('boom');
  });

  it("uses the job's bucket span, in seconds", async () => {
    const mlApi = createMlApi([], [job('mine', '2h')]);
    await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange });
    expect(mlApi.overallBuckets).toHaveBeenCalledWith(
      expect.objectContaining({ bucketSpan: expect.stringMatching(/^\d+s$/) })
    );
    const [[{ bucketSpan }]] = (mlApi.overallBuckets as jest.Mock).mock.calls;
    expect(parseInt(bucketSpan, 10) % 7200).toBe(0);
  });

  it('loads the job once for its bucket span when it is kept in a cache', async () => {
    const mlApi = createMlApi([], [job('mine', '2h')]);
    const bucketSpanCache = new Map<string, number>();

    await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange, bucketSpanCache });
    await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange, bucketSpanCache });

    expect(mlApi.jobs.jobs).toHaveBeenCalledTimes(1);
    expect(mlApi.overallBuckets).toHaveBeenCalledTimes(2);
    expect(bucketSpanCache.get('mine')).toBe(7200);
  });

  it('does not keep anything for a job which has been deleted', async () => {
    const mlApi = createMlApi([], [job('other', '15m')]);
    const bucketSpanCache = new Map<string, number>();

    await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange, bucketSpanCache });

    expect(bucketSpanCache.size).toBe(0);
  });

  it('loads the scores of the job', async () => {
    const mlApi = createMlApi();
    await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange });
    expect(mlApi.jobs.jobs).toHaveBeenCalledWith(['mine']);
    expect(mlApi.overallBuckets).toHaveBeenCalledWith(
      expect.objectContaining({
        jobId: ['mine'],
        topN: 1,
        bucketSpan: '900s',
        start: 0,
        end: 24 * HOUR_MS,
      })
    );
  });

  it('converts the overall buckets to ranges', async () => {
    const mlApi = createMlApi([
      { timestamp: HOUR_MS, overall_score: 60 },
      { timestamp: 2 * HOUR_MS, overall_score: 1 },
    ]);
    const ranges = await loadAnomalyRanges({ mlApi, jobId: 'mine', timeRange });
    expect(ranges).toEqual([
      { jobId: 'mine', start: HOUR_MS, end: HOUR_MS + 900 * 1000, score: 60 },
    ]);
  });
});
