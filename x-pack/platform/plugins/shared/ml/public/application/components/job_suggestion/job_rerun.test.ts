/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  clearJobRerun,
  getJobRerun$,
  isRerunInProgress,
  rerunJob,
  type RerunState,
} from './job_rerun';
import { getResultsRefresh$ } from './selected_job';

const INDEX_PATTERN = 'rerun-*';
const QUERY = { bool: { filter: [{ term: { 'host.name': 'a' } }] } };
const TIME_RANGE = { start: 1000, end: 2000 };

interface JobState {
  state: string;
  datafeedState: string;
  /** The percentage of the time range the datafeed has analyzed */
  progress?: number;
}

/** The job service, with a job whose state is changed by the test between the checks. */
const createMlApi = (jobId: string, initial: JobState) => {
  let current: JobState = { ...initial };
  const calls: string[] = [];
  const mlApi = {
    jobs: {
      jobs: jest.fn(async () => [
        {
          job_id: jobId,
          state: current.state,
          data_description: { time_field: '@timestamp' },
          datafeed_config: {
            datafeed_id: `datafeed-${jobId}`,
            state: current.datafeedState,
            indices: ['logs-a', 'logs-b'],
            runtime_mappings: { hour: { type: 'long' } },
          },
        },
      ]),
      getLookBackProgress: jest.fn(async () => ({
        progress: current.progress ?? 0,
        isRunning: current.datafeedState !== 'stopped',
        isJobClosed: current.state === 'closed',
        isJobFailed: current.state === 'failed',
      })),
      stopDatafeeds: jest.fn(async (ids: string[]) => {
        calls.push('stopDatafeeds');
        return { [ids[0]]: { stopped: true } };
      }),
      closeJobs: jest.fn(async (ids: string[]) => {
        calls.push('closeJobs');
        return { [ids[0]]: { closed: true } };
      }),
      resetJobs: jest.fn(async (ids: string[]) => {
        calls.push('resetJobs');
        return { [ids[0]]: { reset: true, task: 'task-1' } };
      }),
      forceStartDatafeeds: jest.fn(async (ids: string[]) => {
        calls.push('forceStartDatafeeds');
        return { [ids[0]]: { started: true } };
      }),
    },
    updateDatafeed: jest.fn(async () => {
      calls.push('updateDatafeed');
      return {};
    }),
    getTimeFieldRange: jest.fn(async () => ({ success: true, start: 100, end: 500 })),
  };
  const setState = (next: Partial<JobState>) => {
    current = { ...current, ...next };
  };
  return { mlApi, calls, setState };
};

/** Records the progress of the re-run of the job. */
const recordStates = (jobId: string) => {
  const states: Array<RerunState | undefined> = [];
  getJobRerun$(jobId).subscribe((state) => states.push(state));
  return states;
};

describe('rerunJob', () => {
  it('stops a running job, updates its query, resets it and runs it until its datafeed stops', async () => {
    const jobId = 'running-job';
    const { mlApi, calls, setState } = createMlApi(jobId, {
      state: 'opened',
      datafeedState: 'started',
    });
    const states = recordStates(jobId);
    const refreshesBefore = getResultsRefresh$(INDEX_PATTERN).getValue();

    // Each wait is where the job changes, as Elasticsearch would change it
    const changes: Array<Partial<JobState>> = [
      { datafeedState: 'stopped', state: 'closed' },
      { state: 'opened', datafeedState: 'started', progress: 50 },
      { progress: 52 },
      { state: 'closed', datafeedState: 'stopped', progress: 98 },
    ];
    const wait = jest.fn(async () => {
      setState(changes.shift() ?? {});
    });
    mlApi.jobs.stopDatafeeds.mockImplementation(async (ids: string[]) => {
      calls.push('stopDatafeeds');
      setState({ datafeedState: 'stopping', state: 'closing' });
      return { [ids[0]]: { stopped: true } };
    });

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      timeRange: TIME_RANGE,
      wait,
    });

    expect(calls).toEqual(['stopDatafeeds', 'updateDatafeed', 'resetJobs', 'forceStartDatafeeds']);
    expect(mlApi.jobs.stopDatafeeds).toHaveBeenCalledWith([`datafeed-${jobId}`], true);
    expect(mlApi.updateDatafeed).toHaveBeenCalledWith({
      datafeedId: `datafeed-${jobId}`,
      datafeedConfig: { query: QUERY },
    });
    expect(mlApi.jobs.forceStartDatafeeds).toHaveBeenCalledWith([`datafeed-${jobId}`], 1000, 2000);
    expect(mlApi.getTimeFieldRange).not.toHaveBeenCalled();
    expect(mlApi.jobs.getLookBackProgress).toHaveBeenCalledWith(
      jobId,
      1000,
      2000,
      `datafeed-${jobId}`
    );
    expect(states.filter(Boolean)).toEqual([
      { status: 'inProgress', step: 'stopping' },
      { status: 'inProgress', step: 'updating' },
      { status: 'inProgress', step: 'resetting' },
      { status: 'inProgress', step: 'starting' },
      { status: 'inProgress', step: 'running', progress: 0 },
      { status: 'inProgress', step: 'running', progress: 50 },
      { status: 'inProgress', step: 'running', progress: 52 },
      // It is 100% once the datafeed has stopped
      { status: 'inProgress', step: 'running', progress: 100 },
      { status: 'finished' },
    ]);
    // After the reset, when it starts, at 50% but not at 52%, when the datafeed stops, and for
    // about 5 seconds after it has stopped
    expect(getResultsRefresh$(INDEX_PATTERN).getValue() - refreshesBefore).toBe(2 + 1 + 1 + 3);
    // Once while it stops, 3 times while it runs, and 3 times after the datafeed has stopped
    expect(wait).toHaveBeenCalledTimes(1 + 3 + 3);
    // Only while it stops, as the progress is checked while it runs
    expect(mlApi.jobs.jobs).toHaveBeenCalledTimes(1 + 2);
    expect(mlApi.jobs.getLookBackProgress).toHaveBeenCalledTimes(3);
  });

  it('runs the datafeed over all of the data the query finds when there is no time range', async () => {
    const jobId = 'all-data-job';
    const { mlApi } = createMlApi(jobId, { state: 'closed', datafeedState: 'stopped' });
    const states = recordStates(jobId);

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    });

    expect(mlApi.getTimeFieldRange).toHaveBeenCalledWith({
      index: 'logs-a,logs-b',
      timeFieldName: '@timestamp',
      query: QUERY,
      runtimeMappings: { hour: { type: 'long' } },
      indicesOptions: undefined,
    });
    // The end isn't included, so it is just after the last document
    expect(mlApi.jobs.forceStartDatafeeds).toHaveBeenCalledWith([`datafeed-${jobId}`], 100, 501);
    expect(states.filter(Boolean)[0]).toEqual({ status: 'inProgress', step: 'findingTimeRange' });
    expect(getJobRerun$(jobId).getValue()).toEqual({ status: 'finished' });
  });

  it('fails without changing the job when the query finds no data', async () => {
    const jobId = 'no-data-job';
    const { mlApi, calls } = createMlApi(jobId, { state: 'opened', datafeedState: 'started' });
    mlApi.getTimeFieldRange.mockResolvedValue({ success: true, start: 0, end: 0 });

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    });

    expect(calls).toEqual([]);
    expect(getJobRerun$(jobId).getValue()).toEqual({
      status: 'failed',
      step: 'findingTimeRange',
      error: 'The query finds no data to analyze.',
    });
  });

  it('does not stop or close a job which is already closed', async () => {
    const jobId = 'closed-job';
    const { mlApi, calls, setState } = createMlApi(jobId, {
      state: 'closed',
      datafeedState: 'stopped',
    });
    const wait = jest.fn(async () => setState({ datafeedState: 'stopped' }));

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait,
    });

    expect(calls).toEqual(['updateDatafeed', 'resetJobs', 'forceStartDatafeeds']);
    expect(getJobRerun$(jobId).getValue()).toEqual({ status: 'finished' });
  });

  it('closes a job which is open without its datafeed running', async () => {
    const jobId = 'open-job';
    const { mlApi, calls, setState } = createMlApi(jobId, {
      state: 'opened',
      datafeedState: 'stopped',
    });
    mlApi.jobs.closeJobs.mockImplementation(async (ids: string[]) => {
      calls.push('closeJobs');
      setState({ state: 'closed' });
      return { [ids[0]]: { closed: true } };
    });

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    });

    expect(calls).toEqual(['closeJobs', 'updateDatafeed', 'resetJobs', 'forceStartDatafeeds']);
  });

  it('waits for the job to have been reset before it starts the datafeed', async () => {
    const jobId = 'reset-job';
    const { mlApi, calls } = createMlApi(jobId, { state: 'closed', datafeedState: 'stopped' });
    let finishReset: () => void = () => {};
    mlApi.jobs.resetJobs.mockImplementation(
      (ids: string[]) =>
        new Promise((resolve) => {
          calls.push('resetJobs');
          finishReset = () => resolve({ [ids[0]]: { reset: true } } as never);
        })
    );

    const rerun = rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(mlApi.jobs.resetJobs).toHaveBeenCalledWith([jobId], false, true);
    expect(mlApi.jobs.forceStartDatafeeds).not.toHaveBeenCalled();

    finishReset();
    await rerun;
    expect(calls).toEqual(['updateDatafeed', 'resetJobs', 'forceStartDatafeeds']);
  });

  it('fails at the step whose request fails, with its error', async () => {
    const jobId = 'reset-fails-job';
    const { mlApi } = createMlApi(jobId, { state: 'closed', datafeedState: 'stopped' });
    mlApi.jobs.resetJobs.mockResolvedValue({
      [jobId]: { reset: false, error: { error: { reason: 'cannot reset' }, status: 409 } },
    } as never);

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    });

    expect(mlApi.jobs.forceStartDatafeeds).not.toHaveBeenCalled();
    expect(getJobRerun$(jobId).getValue()).toEqual({
      status: 'failed',
      step: 'resetting',
      error: 'cannot reset',
    });
  });

  it('fails when the job fails while it runs', async () => {
    const jobId = 'failing-job';
    const { mlApi, setState } = createMlApi(jobId, { state: 'closed', datafeedState: 'stopped' });
    mlApi.jobs.forceStartDatafeeds.mockImplementation(async (ids: string[]) => {
      setState({ state: 'opened', datafeedState: 'started' });
      return { [ids[0]]: { started: true } };
    });
    const wait = jest.fn(async () => setState({ state: 'failed' }));

    await rerunJob({
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait,
    });

    expect(getJobRerun$(jobId).getValue()).toEqual(
      expect.objectContaining({ status: 'failed', step: 'running' })
    );
  });

  it('does not re-run a job which is already being re-run', async () => {
    const jobId = 'twice-job';
    const { mlApi } = createMlApi(jobId, { state: 'closed', datafeedState: 'stopped' });
    let finishUpdate: () => void = () => {};
    mlApi.updateDatafeed.mockImplementation(
      () => new Promise((resolve) => (finishUpdate = () => resolve({})))
    );
    const options = {
      mlApi: mlApi as never,
      jobId,
      indexPattern: INDEX_PATTERN,
      query: QUERY,
      wait: async () => {},
    };

    const first = rerunJob(options);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(isRerunInProgress(getJobRerun$(jobId).getValue())).toBe(true);

    await rerunJob(options);
    expect(mlApi.updateDatafeed).toHaveBeenCalledTimes(1);

    finishUpdate();
    await first;
    expect(isRerunInProgress(getJobRerun$(jobId).getValue())).toBe(false);
  });

  it('forgets how a re-run ended, but not one which is in progress', () => {
    const jobId = 'cleared-job';
    getJobRerun$(jobId).next({ status: 'inProgress', step: 'running' });
    clearJobRerun(jobId);
    expect(getJobRerun$(jobId).getValue()).toEqual({ status: 'inProgress', step: 'running' });

    getJobRerun$(jobId).next({ status: 'finished' });
    clearJobRerun(jobId);
    expect(getJobRerun$(jobId).getValue()).toBeUndefined();
  });
});
