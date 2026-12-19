/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MlClient } from '../../lib/ml_client';
import { datafeedReadsIndices, jobsForIndices } from './jobs_for_indices';

describe('datafeedReadsIndices', () => {
  it('matches a datafeed one of whose indices is the index pattern', () => {
    expect(datafeedReadsIndices(['logs-*'], ['logs-*'])).toBe(true);
    expect(datafeedReadsIndices(['metrics-*', 'logs-*'], ['logs-*'])).toBe(true);
    expect(datafeedReadsIndices('logs-*', ['logs-*'])).toBe(true);
  });

  it('matches a datafeed whose indices together make up the index pattern', () => {
    expect(datafeedReadsIndices(['logs-a', 'logs-b'], ['logs-a', 'logs-b'])).toBe(true);
  });

  it('does not match a datafeed which reads other indices, or only some of them', () => {
    expect(datafeedReadsIndices(['metrics-*'], ['logs-*'])).toBe(false);
    expect(datafeedReadsIndices(['logs-a'], ['logs-a', 'logs-b'])).toBe(false);
    expect(datafeedReadsIndices(['logs-a', 'logs-b', 'logs-c'], ['logs-a', 'logs-b'])).toBe(false);
  });
});

describe('jobsForIndices', () => {
  const datafeed = (jobId: string, indices: string[]) => ({
    datafeed_id: `datafeed-${jobId}`,
    job_id: jobId,
    indices,
  });
  const job = (jobId: string, description?: string) => ({ job_id: jobId, description });

  const createMlClient = (datafeeds: unknown[], jobs: unknown[]) =>
    ({
      getDatafeeds: jest.fn().mockResolvedValue({ count: datafeeds.length, datafeeds }),
      getJobs: jest.fn().mockResolvedValue({ count: jobs.length, jobs }),
    }) as unknown as jest.Mocked<MlClient>;

  it('returns the jobs whose datafeed reads the indices, with their descriptions', async () => {
    const mlClient = createMlClient(
      [datafeed('logs', ['logs-*']), datafeed('metrics', ['metrics-*'])],
      [job('logs', 'Watches the logs'), job('metrics', 'Watches the metrics')]
    );

    expect(await jobsForIndices(mlClient, ['logs-*'])).toEqual([
      { jobId: 'logs', description: 'Watches the logs', datafeedIndices: ['logs-*'] },
    ]);
  });

  it('loads only the configs of the datafeeds and jobs, not their stats', async () => {
    const mlClient = createMlClient([], []);

    await jobsForIndices(mlClient, ['logs-*']);

    expect(mlClient.getDatafeeds).toHaveBeenCalledWith();
    expect(mlClient.getJobs).toHaveBeenCalledWith();
  });

  it('gives an empty description to a job which has none', async () => {
    const mlClient = createMlClient([datafeed('logs', ['logs-*'])], [job('logs')]);

    expect(await jobsForIndices(mlClient, ['logs-*'])).toEqual([
      { jobId: 'logs', description: '', datafeedIndices: ['logs-*'] },
    ]);
  });

  it('leaves out a job which was deleted after its datafeed was loaded', async () => {
    const mlClient = createMlClient([datafeed('gone', ['logs-*'])], []);

    expect(await jobsForIndices(mlClient, ['logs-*'])).toEqual([]);
  });
});
