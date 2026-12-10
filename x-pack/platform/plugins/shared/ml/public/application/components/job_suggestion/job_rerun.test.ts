/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getJobRerun$, isRerunInProgress, rerunJob, type RerunState } from './job_rerun';
import { getResultsRefresh$ } from './selected_job';

const INDEX_PATTERN = 'rerun-*';
const QUERY = { bool: { filter: [{ term: { 'host.name': 'a' } }] } };

interface JobState {
  state: string;
  datafeedState: string;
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
          datafeed_config: { datafeed_id: `datafeed-${jobId}`, state: current.datafeedState },
        },
      ]),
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
      { state: 'opened', datafeedState: 'started' },
      { state: 'closed', datafeedState: 'stopped' },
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
      wait,
    });

    expect(calls).toEqual(['stopDatafeeds', 'updateDatafeed', 'resetJobs', 'forceStartDatafeeds']);
    expect(mlApi.jobs.stopDatafeeds).toHaveBeenCalledWith([`datafeed-${jobId}`], true);
    expect(mlApi.updateDatafeed).toHaveBeenCalledWith({
      datafeedId: `datafeed-${jobId}`,
      datafeedConfig: { query: QUERY },
    });
    expect(mlApi.jobs.forceStartDatafeeds).toHaveBeenCalledWith(
      [`datafeed-${jobId}`],
      0,
      expect.any(Number)
    );
    expect(states.filter(Boolean)).toEqual([
      { status: 'inProgress', step: 'stopping' },
      { status: 'inProgress', step: 'updating' },
      { status: 'inProgress', step: 'resetting' },
      { status: 'inProgress', step: 'starting' },
      { status: 'inProgress', step: 'running' },
      { status: 'finished' },
    ]);
    // After the reset, when it starts, every 2 seconds while it runs, and for about 5 seconds
    // after the datafeed has stopped
    expect(getResultsRefresh$(INDEX_PATTERN).getValue() - refreshesBefore).toBe(2 + 2 + 3);
    // Once while it stops, twice while it runs, and 3 times after the datafeed has stopped
    expect(wait).toHaveBeenCalledTimes(1 + 2 + 3);
    // Before it stops, twice until it has stopped, and with each load of the results while it runs
    expect(mlApi.jobs.jobs).toHaveBeenCalledTimes(1 + 2 + 2);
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
});
