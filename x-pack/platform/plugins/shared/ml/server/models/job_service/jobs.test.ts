/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { MlClient } from '../../lib/ml_client';
import type { ServerlessInfo } from '../../types';
import { jobsProvider } from './jobs';

describe('resetJobs', () => {
  const mlClient = { resetJob: jest.fn() };
  const { resetJobs } = jobsProvider(
    { asInternalUser: {} } as unknown as IScopedClusterClient,
    mlClient as unknown as MlClient,
    {} as ServerlessInfo
  );

  beforeEach(() => {
    mlClient.resetJob.mockReset();
  });

  it('starts the reset, without waiting for it to finish, by default', async () => {
    mlClient.resetJob.mockResolvedValue({ task: 'node:1' });

    const results = await resetJobs(['my-job']);

    expect(results).toEqual({ 'my-job': { reset: true, task: 'node:1' } });
    expect(mlClient.resetJob).toHaveBeenCalledWith(
      { job_id: 'my-job', wait_for_completion: false, delete_user_annotations: false },
      undefined
    );
  });

  it('waits for the reset to finish when asked to, for longer than a request usually may take', async () => {
    mlClient.resetJob.mockResolvedValue({ acknowledged: true });

    const results = await resetJobs(['my-job'], true, true);

    expect(results).toEqual({ 'my-job': { reset: true } });
    expect(mlClient.resetJob).toHaveBeenCalledWith(
      { job_id: 'my-job', wait_for_completion: true, delete_user_annotations: true },
      { requestTimeout: 2 * 60 * 1000 }
    );
  });
});

describe('getLookBackProgress', () => {
  const mlClient = { getJobStats: jest.fn(), getDatafeedStats: jest.fn() };
  const { getLookBackProgress } = jobsProvider(
    { asInternalUser: {} } as unknown as IScopedClusterClient,
    mlClient as unknown as MlClient,
    {} as ServerlessInfo
  );

  const mockStats = (jobState: string, datafeedState: string) => {
    mlClient.getJobStats.mockResolvedValue({
      jobs: [{ state: jobState, data_counts: { latest_record_timestamp: 1250 } }],
    });
    mlClient.getDatafeedStats.mockResolvedValue({ datafeeds: [{ state: datafeedState }] });
  };

  beforeEach(() => {
    mlClient.getJobStats.mockReset();
    mlClient.getDatafeedStats.mockReset();
  });

  it('gives how far through the time range the job is, using the datafeed named after the job', async () => {
    mockStats('opened', 'started');

    const progress = await getLookBackProgress('my-job', 1000, 2000);

    expect(progress).toEqual({
      progress: 25,
      isRunning: true,
      isJobClosed: false,
      isJobFailed: false,
    });
    expect(mlClient.getDatafeedStats).toHaveBeenCalledWith({ datafeed_id: 'datafeed-my-job' });
  });

  it('uses the datafeed it is given, and says when the job has failed', async () => {
    mockStats('failed', 'stopped');

    const progress = await getLookBackProgress('my-job', 1000, 2000, 'my-datafeed');

    expect(progress).toEqual({
      progress: 25,
      isRunning: false,
      isJobClosed: false,
      isJobFailed: true,
    });
    expect(mlClient.getDatafeedStats).toHaveBeenCalledWith({ datafeed_id: 'my-datafeed' });
  });
});
