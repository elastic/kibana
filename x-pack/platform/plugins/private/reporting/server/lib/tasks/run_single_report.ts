/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import moment from 'moment';
import type { KibanaRequest } from '@kbn/core/server';
import type { ConcreteTaskInstance, TaskInstance } from '@kbn/task-manager-plugin/server';

import { ScheduleType } from '@kbn/reporting-server';
import { EXPORT_TYPE_SINGLE, JOB_STATUS } from '@kbn/reporting-common';
import type { ReportTaskParams } from '.';
import { REPORTING_EXECUTE_TYPE } from '.';
import { SavedReport } from '../store';
import type { ReportProcessingFields } from '../store/store';
import { errorLogger } from './error_logger';
import { InterruptedReportError } from './interrupted_report_error';
import { ReportAlreadyFinishedError } from './report_already_finished_error';
import type { PrepareJobResults } from './run_report';
import { RunReportTask } from './run_report';
import type { RenderRetryState } from './render_retry';
import { isNewAttempt } from './render_retry';

type SingleReportTaskInstance = Omit<TaskInstance, 'params'> & {
  params: ReportTaskParams;
};
export class RunSingleReportTask extends RunReportTask<ReportTaskParams> {
  public readonly exportType = EXPORT_TYPE_SINGLE;
  protected readonly scheduleType = ScheduleType.SINGLE;
  protected readonly reschedulesRenderRetries = true;

  public get TYPE() {
    return REPORTING_EXECUTE_TYPE;
  }

  /** `newAttempt` is false when the last run was only queuing for page-render-service. */
  private async claimJob(task: ReportTaskParams, newAttempt = true): Promise<SavedReport> {
    const store = await this.opts.reporting.getStore();
    const report = await store.findReportFromTask(task); // receives seq_no and primary_term

    // A report is only saved as failed once it will not be attempted again. The task can still
    // run again if Kibana stopped before the task was removed, and must not repeat the export.
    if (report.status === 'completed' || report.status === 'failed') {
      throw new ReportAlreadyFinishedError(
        `Can not claim the report job: it is already ${report.status}!`
      );
    }

    if (newAttempt) {
      const hasNoAttemptsLeft = report.attempts >= this.getMaxAttempts().maxTaskAttempts;
      // An attempt that ends, however badly, moves the report out of processing or clears its
      // expiration. One cut short by Kibana stopping does neither.
      const wasInterrupted =
        report.status === JOB_STATUS.PROCESSING && Boolean(report.process_expiration);
      if (wasInterrupted) {
        // Kibana can stop for a reason unrelated to the report, so an interrupted first attempt
        // is retried. A second interruption is taken as caused by the report. Only the last
        // attempt is known to have been interrupted, so an earlier error counts against it too.
        const isFirstAttempt = report.attempts <= 1;
        const isAbandoned =
          hasNoAttemptsLeft ||
          (!isFirstAttempt && (await this.isAbandonedWhenInterrupted(report.jobtype)));
        if (isAbandoned) {
          throw new InterruptedReportError(report);
        }
        this.logger.warn(
          `Report ${report._id} did not record the outcome of attempt ${report.attempts}, most likely because Kibana stopped unexpectedly. It will be generated again.`,
          { tags: [report._id] }
        );
      }
      // Task Manager no longer enforces this limit, as it is allowed one attempt more.
      if (hasNoAttemptsLeft) {
        throw new Error(`Can not claim the report job: it has no attempts left!`);
      }
    }

    const m = moment();
    const startTime = m.toISOString();
    const expirationTime = m.add(this.queueTimeout).toISOString();

    const doc: ReportProcessingFields = {
      kibana_id: this.kibanaId,
      kibana_name: this.kibanaName,
      attempts: newAttempt ? report.attempts + 1 : report.attempts,
      max_attempts: this.getMaxAttempts().maxTaskAttempts,
      started_at: startTime,
      timeout: this.queueTimeout,
      process_expiration: expirationTime,
    };

    const claimedReport = new SavedReport({ ...report, ...doc });

    this.logger.info(
      `Claiming ${claimedReport.jobtype} ${report._id} ` +
        `[_index: ${report._index}] ` +
        `[_seq_no: ${report._seq_no}] ` +
        `[_primary_term: ${report._primary_term}] ` +
        `[attempts: ${doc.attempts}] ` +
        `[process_expiration: ${expirationTime}]`,
      { tags: [report._id] }
    );

    // event tracking of claimed job
    if (newAttempt) {
      const eventTracker = this.getEventTracker(report);
      const timeSinceCreation = Date.now() - new Date(report.created_at).valueOf();
      eventTracker?.claimJob({ timeSinceCreation, scheduleType: ScheduleType.SINGLE });
    }

    const resp = await store.setReportClaimed(claimedReport, doc);
    claimedReport._seq_no = resp._seq_no!;
    claimedReport._primary_term = resp._primary_term!;

    return claimedReport;
  }

  protected async prepareJob(taskInstance: ConcreteTaskInstance): Promise<PrepareJobResults> {
    const { params: reportTaskParams } = taskInstance;

    let report: SavedReport | undefined;

    // find the job in the store and set status to processing
    const task = reportTaskParams as ReportTaskParams;
    const jobId = task?.id;

    try {
      if (!jobId) {
        throw new Error('Invalid report data provided in scheduled task!');
      }

      // Update job status to claimed
      report = await this.claimJob(
        task,
        isNewAttempt(taskInstance.state as RenderRetryState | undefined, taskInstance.attempts)
      );

      // Track report in UI
      this.opts.reporting.trackReport(jobId);
    } catch (failedToClaim) {
      if (failedToClaim instanceof InterruptedReportError) {
        this.logger.warn(
          `${failedToClaim.message}, most likely because Kibana stopped unexpectedly. It will not be generated again.`,
          { tags: [jobId] }
        );
        return { jobId, report: failedToClaim.report, task, isInterrupted: true };
      }

      // error claiming report - log the error
      // could be version conflict, or too many attempts or no longer connected to ES
      errorLogger(this.logger, `Error in claiming ${jobId}`, failedToClaim);

      if (failedToClaim instanceof ReportAlreadyFinishedError) {
        return { jobId, isAlreadyFinished: true };
      }
    }

    return { jobId, report, task };
  }

  protected getMaxAttempts() {
    return {
      maxTaskAttempts: this.opts.config.capture.maxAttempts ?? 1,
      maxRetries: 0, // no retries within a single task run
    };
  }

  protected async notify(): Promise<void> {}

  public getTaskDefinition() {
    const queueTimeout = this.getQueueTimeoutAsInterval();
    const maxConcurrency = this.getMaxConcurrency();
    // One more than a report gets. When Kibana stops during the last attempt, the extra run only
    // marks the report as failed; without it the task is deleted and the report stays processing.
    const maxAttempts = this.getMaxAttempts().maxTaskAttempts + 1;

    return {
      type: REPORTING_EXECUTE_TYPE,
      title: 'Reporting: execute job',
      createTaskRunner: this.getTaskRunner(),
      maxAttempts,
      timeout: queueTimeout,
      maxConcurrency,
    };
  }

  public async scheduleTask(
    request: KibanaRequest,
    params: ReportTaskParams,
    options?: { useInternalUser?: boolean }
  ) {
    const useInternalUser = options?.useInternalUser ?? false;
    const reportingHealth = await this.opts.reporting.getHealthInfo();
    const shouldScheduleWithApiKey =
      reportingHealth.hasPermanentEncryptionKey && reportingHealth.isSufficientlySecure;
    const taskInstance: SingleReportTaskInstance = {
      taskType: REPORTING_EXECUTE_TYPE,
      state: {},
      params: {
        ...params,
        useInternalUser,
      },
    };

    return shouldScheduleWithApiKey
      ? await this.getTaskManagerStart().schedule(taskInstance, { request })
      : await this.getTaskManagerStart().schedule(taskInstance);
  }
}
