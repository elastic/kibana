/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IScopedClusterClient } from '@kbn/core/server';
import type { MlClient } from '../../lib/ml_client';
import { datafeedsProvider } from './datafeeds';

const conflict = (reason: string) => Object.assign(new Error(reason), { statusCode: 409 });

describe('forceStartDatafeeds', () => {
  const mlClient = {
    getDatafeeds: jest.fn(),
    openJob: jest.fn(),
    getJobStats: jest.fn(),
    startDatafeed: jest.fn(),
  };
  const { forceStartDatafeeds } = datafeedsProvider(
    {} as IScopedClusterClient,
    mlClient as unknown as MlClient
  );
  const jobState = (state: string) => ({ jobs: [{ job_id: 'my-job', state }] });

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    mlClient.getDatafeeds.mockResolvedValue({
      datafeeds: [{ datafeed_id: 'datafeed-my-job', job_id: 'my-job' }],
    });
    mlClient.startDatafeed.mockResolvedValue({ started: true });
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('opens the job, then starts its datafeed', async () => {
    mlClient.openJob.mockResolvedValue({ opened: true });

    const results = await forceStartDatafeeds(['datafeed-my-job'], 0, 1000);

    expect(results).toEqual({ 'datafeed-my-job': { started: true } });
    expect(mlClient.openJob).toHaveBeenCalledWith({ job_id: 'my-job' });
    expect(mlClient.startDatafeed).toHaveBeenCalledWith({
      datafeed_id: 'datafeed-my-job',
      start: '0',
      end: '1000',
    });
  });

  it('starts the datafeed of a job which is already open', async () => {
    mlClient.openJob.mockRejectedValue(conflict('already open'));
    mlClient.getJobStats.mockResolvedValue(jobState('opened'));

    const results = await forceStartDatafeeds(['datafeed-my-job'], 0, 1000);

    expect(results).toEqual({ 'datafeed-my-job': { started: true } });
    expect(mlClient.openJob).toHaveBeenCalledTimes(1);
  });

  it('opens a job which is being reset once the reset has finished', async () => {
    mlClient.openJob
      .mockRejectedValueOnce(conflict('cannot open job because it is executing [reset]'))
      .mockRejectedValueOnce(conflict('cannot open job because it is executing [reset]'))
      .mockResolvedValue({ opened: true });
    mlClient.getJobStats.mockResolvedValue(jobState('closed'));

    const started = forceStartDatafeeds(['datafeed-my-job'], 0, 1000);
    await jest.advanceTimersByTimeAsync(2000);

    expect(await started).toEqual({ 'datafeed-my-job': { started: true } });
    expect(mlClient.openJob).toHaveBeenCalledTimes(3);
    expect(mlClient.startDatafeed).toHaveBeenCalledTimes(1);
  });

  it('does not start the datafeed when the job cannot be opened in time', async () => {
    const error = Object.assign(conflict('cannot open job'), { body: 'cannot open job' });
    mlClient.openJob.mockRejectedValue(error);
    mlClient.getJobStats.mockResolvedValue(jobState('closed'));

    const started = forceStartDatafeeds(['datafeed-my-job'], 0, 1000);
    await jest.advanceTimersByTimeAsync(31 * 1000);

    expect(await started).toEqual({
      'datafeed-my-job': { started: false, error: 'cannot open job' },
    });
    expect(mlClient.startDatafeed).not.toHaveBeenCalled();
  });

  it('does not retry a job which cannot be opened for another reason', async () => {
    const error = Object.assign(new Error('not found'), { statusCode: 404, body: 'not found' });
    mlClient.openJob.mockRejectedValue(error);

    const results = await forceStartDatafeeds(['datafeed-my-job'], 0, 1000);

    expect(results).toEqual({ 'datafeed-my-job': { started: false, error: 'not found' } });
    expect(mlClient.openJob).toHaveBeenCalledTimes(1);
    expect(mlClient.getJobStats).not.toHaveBeenCalled();
  });
});
