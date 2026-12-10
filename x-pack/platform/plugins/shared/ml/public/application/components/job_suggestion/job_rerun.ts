/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { BehaviorSubject } from 'rxjs';
import type { estypes } from '@elastic/elasticsearch';
import { i18n } from '@kbn/i18n';
import { extractErrorMessage, type ErrorType } from '@kbn/ml-error-utils';
import type { CombinedJobWithStats } from '@kbn/ml-common-types/anomaly_detection_jobs/combined_job';
import type { MlApi } from '../../services/ml_api_service';
import { DATAFEED_STATE, JOB_STATE } from '../../../../common/constants/states';
import { refreshResults } from './selected_job';

/** The steps of a re-run, in the order they are done. */
export type RerunStep = 'stopping' | 'updating' | 'resetting' | 'starting' | 'running';

export type RerunState =
  | { status: 'inProgress'; step: RerunStep }
  | { status: 'finished' }
  | { status: 'failed'; step: RerunStep; error: string };

type RerunMlApi = Pick<MlApi, 'updateDatafeed'> & {
  jobs: Pick<
    MlApi['jobs'],
    'jobs' | 'stopDatafeeds' | 'closeJobs' | 'resetJobs' | 'forceStartDatafeeds'
  >;
};

interface RerunOptions {
  mlApi: RerunMlApi;
  jobId: string;
  /** The chart of the index pattern shows the results of the job while it runs. */
  indexPattern: string;
  query: estypes.QueryDslQueryContainer;
  /** Waits between the checks of the job's state. */
  wait?: (ms: number) => Promise<void>;
}

// How often the state of the job is checked while it stops, closes and resets
const STATE_POLL_MS = 2000;
// How often the results are loaded again while the datafeed runs
const RUN_POLL_MS = 2000;
// How many times the results are loaded for each check of the job's state while the datafeed runs,
// which is about every 2 seconds
const POLLS_PER_STATE_CHECK = Math.ceil(2000 / RUN_POLL_MS);
// How many more times the results are loaded once the datafeed has stopped, as the job may still be
// writing them. It is about 5 seconds.
const POLLS_AFTER_STOP = Math.ceil(5000 / RUN_POLL_MS);
// How long the job is waited for to stop, close or reset
const STATE_TIMEOUT_MS = 2 * 60 * 1000;

const waitFor = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const reruns = new Map<string, BehaviorSubject<RerunState | undefined>>();

/** The progress of the latest re-run of the job, or undefined when it hasn't been re-run on this page. */
export const getJobRerun$ = (jobId: string): BehaviorSubject<RerunState | undefined> => {
  const existing = reruns.get(jobId);
  if (existing) {
    return existing;
  }
  const rerun$ = new BehaviorSubject<RerunState | undefined>(undefined);
  reruns.set(jobId, rerun$);
  return rerun$;
};

export const isRerunInProgress = (state: RerunState | undefined): boolean =>
  state?.status === 'inProgress';

class RerunError extends Error {}

/** The results of the job service's actions, which don't fail the request when one fails. */
type ActionResults = Record<string, { error?: ErrorType } | undefined>;

const requestFailedMessage = i18n.translate('xpack.ml.jobRerun.requestFailedError', {
  defaultMessage: 'The request failed.',
});

const throwIfFailed = (results: ActionResults, id: string, isDone: boolean | undefined) => {
  if (!isDone) {
    const error = results[id]?.error;
    throw new RerunError(
      (error !== undefined && extractErrorMessage(error)) || requestFailedMessage
    );
  }
};

const datafeedState = (job: CombinedJobWithStats) => job.datafeed_config?.state;

/**
 * Re-runs the job with the query: stops the job if it is running, updates the query of its datafeed,
 * resets the job and runs its datafeed from the start of the data until now. Its results are loaded
 * on the chart of the index pattern until the datafeed stops. It goes on when the flyout is closed.
 * Nothing is done while the job is already being re-run.
 */
export const rerunJob = async ({
  mlApi,
  jobId,
  indexPattern,
  query,
  wait = waitFor,
}: RerunOptions): Promise<void> => {
  const rerun$ = getJobRerun$(jobId);
  if (isRerunInProgress(rerun$.getValue())) {
    return;
  }

  let step: RerunStep = 'stopping';
  const setStep = (next: RerunStep) => {
    step = next;
    rerun$.next({ status: 'inProgress', step });
  };

  const loadJob = async (): Promise<CombinedJobWithStats> => {
    const jobs = await mlApi.jobs.jobs([jobId]);
    const job = jobs.find(({ job_id: id }) => id === jobId);
    if (!job) {
      throw new RerunError(
        i18n.translate('xpack.ml.jobRerun.jobNotFoundError', {
          defaultMessage: 'The job {jobId} was not found.',
          values: { jobId },
        })
      );
    }
    return job;
  };

  const waitUntil = async (isReady: (job: CombinedJobWithStats) => boolean) => {
    const deadline = Date.now() + STATE_TIMEOUT_MS;
    let job = await loadJob();
    while (!isReady(job)) {
      if (Date.now() > deadline) {
        throw new RerunError(
          i18n.translate('xpack.ml.jobRerun.timeoutError', {
            defaultMessage: 'The job took too long. Check its state in the jobs list.',
          })
        );
      }
      await wait(STATE_POLL_MS);
      job = await loadJob();
    }
    return job;
  };

  try {
    setStep('stopping');
    let job = await loadJob();
    const datafeedId = job.datafeed_config?.datafeed_id;
    if (!datafeedId) {
      throw new RerunError(
        i18n.translate('xpack.ml.jobRerun.noDatafeedError', {
          defaultMessage: 'The job {jobId} has no datafeed.',
          values: { jobId },
        })
      );
    }
    if (datafeedState(job) !== DATAFEED_STATE.STOPPED) {
      const results: ActionResults & Record<string, { stopped?: boolean }> =
        await mlApi.jobs.stopDatafeeds([datafeedId], true);
      throwIfFailed(results, datafeedId, results[datafeedId]?.stopped);
      job = await waitUntil((current) => datafeedState(current) === DATAFEED_STATE.STOPPED);
    }
    // The job can be open without its datafeed running, and is closed while it is closing
    if (job.state !== JOB_STATE.CLOSED) {
      if (job.state !== JOB_STATE.CLOSING) {
        const results: ActionResults & Record<string, { closed?: boolean }> =
          await mlApi.jobs.closeJobs([jobId]);
        throwIfFailed(results, jobId, results[jobId]?.closed);
      }
      await waitUntil((current) => current.state === JOB_STATE.CLOSED);
    }

    setStep('updating');
    await mlApi.updateDatafeed({ datafeedId, datafeedConfig: { query } });

    setStep('resetting');
    // The job can't be opened until it has been reset, so the response waits until it has
    const resetResults = await mlApi.jobs.resetJobs([jobId], false, true);
    throwIfFailed(resetResults, jobId, resetResults[jobId]?.reset);
    // The results which were deleted leave the chart
    refreshResults(indexPattern);

    setStep('starting');
    const startResults: ActionResults & Record<string, { started?: boolean }> =
      await mlApi.jobs.forceStartDatafeeds([datafeedId], 0, Date.now());
    throwIfFailed(startResults, datafeedId, startResults[datafeedId]?.started);

    setStep('running');
    refreshResults(indexPattern);
    let isRunning = true;
    for (let poll = 1; isRunning; poll++) {
      await wait(RUN_POLL_MS);
      refreshResults(indexPattern);
      if (poll % POLLS_PER_STATE_CHECK !== 0) {
        continue;
      }
      job = await loadJob();
      if (job.state === JOB_STATE.FAILED) {
        throw new RerunError(
          i18n.translate('xpack.ml.jobRerun.jobFailedError', {
            defaultMessage: 'The job failed. Check its messages in the jobs list.',
          })
        );
      }
      isRunning = datafeedState(job) !== DATAFEED_STATE.STOPPED;
    }
    for (let poll = 0; poll < POLLS_AFTER_STOP; poll++) {
      await wait(RUN_POLL_MS);
      refreshResults(indexPattern);
    }

    rerun$.next({ status: 'finished' });
  } catch (error) {
    rerun$.next({
      status: 'failed',
      step,
      error:
        error instanceof RerunError
          ? error.message
          : extractErrorMessage(error) || requestFailedMessage,
    });
  }
};
