/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import type { ConcreteTaskInstance, TaskInstance } from '@kbn/task-manager-plugin/server';

import { ScheduleType } from '@kbn/reporting-server';
import { EXPORT_TYPE_SINGLE } from '@kbn/reporting-common';
import type { ReportTaskParams } from '.';
import { REPORTING_EXECUTE_TYPE } from '.';
import type { SavedReport } from '../store';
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
