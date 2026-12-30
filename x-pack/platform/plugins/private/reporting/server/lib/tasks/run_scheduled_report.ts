/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SavedObject } from '@kbn/core/server';
import type { TaskRunResult } from '@kbn/reporting-common/types';
import type { ConcreteTaskInstance, TaskInstance } from '@kbn/task-manager-plugin/server';
import { calculateNextRunAtFromSchedule } from '@kbn/task-manager-plugin/server';

import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { ScheduleType } from '@kbn/reporting-server';
import { renderMustacheString } from '@kbn/actions-plugin/server/lib/mustache_renderer';
import {
  EXPORT_TYPE_SCHEDULED,
  JOB_STATUS,
  MAX_REPORT_AGE_MS,
  QueueTimeoutError,
} from '@kbn/reporting-common';
import {
  SCHEDULED_REPORT_FORM_EMAIL_MESSAGE_DEFAULT_VALUE,
  SCHEDULED_REPORT_FORM_EMAIL_SUBJECT_DEFAULT_VALUE,
} from '../../../common/translations';
import type { ScheduledReportTaskParams, ScheduledReportTaskParamsWithoutSpaceId } from '.';
import { SCHEDULED_REPORTING_EXECUTE_TYPE, TIME_BETWEEN_ATTEMPTS } from '.';
import type { SavedReport } from '../store';
import { errorLogger } from './error_logger';
import { SCHEDULED_REPORT_SAVED_OBJECT_TYPE } from '../../saved_objects';
import type { HandBackResult, PrepareJobResults } from './run_report';
import { RunReportTask } from './run_report';
import { ScheduledReport } from '../store/scheduled_report';
import { InterruptedReportError } from './interrupted_report_error';
import { ReportAlreadyFinishedError } from './report_already_finished_error';
import { scheduledTaskStateSchemaByVersion } from './scheduled_task_state';
import type { ScheduledOccurrenceState } from './render_retry';
import { isNewAttempt } from './render_retry';
import type { ScheduledReportTemplateVariables, ScheduledReportType } from '../../types';

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10mb

type PendingOccurrence = ScheduledOccurrenceState &
  Required<Pick<ScheduledOccurrenceState, 'reportId' | 'reportIndex' | 'occurrenceRunAt'>>;

const getOccurrenceState = ({ state }: ConcreteTaskInstance): ScheduledOccurrenceState =>
  state ?? {};

const isPending = (state: ScheduledOccurrenceState): state is PendingOccurrence =>
  Boolean(state.reportId && state.reportIndex && state.occurrenceRunAt !== undefined);

/** False once a schedule edit, or Task Manager after a failed run, moved the task on. */
const isSameOccurrence = (state: ScheduledOccurrenceState, { runAt }: ConcreteTaskInstance) =>
  state.resumeAt === runAt.getTime();

type ScheduledReportTaskInstance = Omit<TaskInstance, 'params'> & {
  params: Omit<ScheduledReportTaskParams, 'schedule'>;
};
export class RunScheduledReportTask extends RunReportTask<ScheduledReportTaskParams> {
  public readonly exportType = EXPORT_TYPE_SCHEDULED;
  protected readonly scheduleType = ScheduleType.SCHEDULED;
  // A hand-back resumes the same report on the task's next run (see `ScheduledOccurrenceState`).
  protected readonly reschedulesRenderRetries = true;

  public get TYPE() {
    return SCHEDULED_REPORTING_EXECUTE_TYPE;
  }

  protected async prepareJob(taskInstance: ConcreteTaskInstance): Promise<PrepareJobResults> {
    const { runAt, params: scheduledReportTaskParams } = taskInstance;

    let report: SavedReport | undefined;
    let jobId: string;
    let scheduledReport: SavedObject<ScheduledReportType> | undefined;
    const task = scheduledReportTaskParams as ScheduledReportTaskParams;
    const scheduledReportId = task.id;
    const reportSpaceId = task.spaceId || DEFAULT_SPACE_ID;

    try {
      if (!scheduledReportId) {
        throw new Error(
          `Invalid scheduled_report saved object data provided in scheduled task! - No saved object with id "${scheduledReportId}"`
        );
      }

      const internalSoClient = await this.opts.reporting.getInternalSoClient();
      scheduledReport = await internalSoClient.get<ScheduledReportType>(
        SCHEDULED_REPORT_SAVED_OBJECT_TYPE,
        scheduledReportId,
        { namespace: reportSpaceId }
      );

      const store = await this.opts.reporting.getStore();

      const resumed = await this.resumeReport(taskInstance, scheduledReport);
      if (resumed) {
        return resumed;
      }

      const interruptedReport = await this.findInterruptedReport(scheduledReport, runAt);
      if (interruptedReport) {
        this.logger.warn(
          `Scheduled report ${scheduledReportId} did not record the outcome of report ${interruptedReport._id}, most likely because Kibana stopped unexpectedly. It will not be generated again until its next scheduled run.`,
          { tags: [interruptedReport._id] }
        );
        return {
          jobId: interruptedReport._id,
          report: interruptedReport,
          task: interruptedReport.toReportTaskJSON(),
          scheduledReport,
          isInterrupted: true,
        };
      }

      // Add the report to ReportingStore to show as processing
      report = await store.addReport(
        new ScheduledReport({
          runAt,
          maxAttempts: this.getMaxRenderAttempts(),
          kibanaId: this.kibanaId!,
          kibanaName: this.kibanaName!,
          queueTimeout: this.getQueueTimeout().asMilliseconds(),
          scheduledReport,
          spaceId: reportSpaceId,
        })
      );

      jobId = report._id;
      if (!jobId) {
        throw new Error(`Unable to store report document in ReportingStore`);
      }

      // event tracking of claimed job
      const eventTracker = this.getEventTracker(report);
      const timeSinceCreation = Date.now() - new Date(report.created_at).valueOf();
      eventTracker?.claimJob({
        timeSinceCreation,
        scheduledTaskId: report.scheduled_report_id,
        scheduleType: ScheduleType.SCHEDULED,
      });
    } catch (failedToClaim) {
      // error claiming report - log the error
      errorLogger(
        this.logger,
        `Error in running scheduled report ${scheduledReportId}`,
        failedToClaim
      );

      // Otherwise the pending report would wait for the schedule's next occurrence, and fail then.
      const state = getOccurrenceState(taskInstance);
      if (
        isPending(state) &&
        isSameOccurrence(state, taskInstance) &&
        Date.now() - state.occurrenceRunAt < MAX_REPORT_AGE_MS
      ) {
        const retryAt = new Date(Date.now() + TIME_BETWEEN_ATTEMPTS);
        return {
          jobId: state.reportId,
          claimRetry: { runAt: retryAt, state: { ...state, resumeAt: retryAt.getTime() } },
        };
      }
    }

    return {
      jobId: jobId!,
      report,
      task: report?.toReportTaskJSON(),
      scheduledReport,
    };
  }

  /** Claims the report that an earlier run of this occurrence handed back, if there is one. */
  private async resumeReport(
    taskInstance: ConcreteTaskInstance,
    scheduledReport: SavedObject<ScheduledReportType>
  ): Promise<PrepareJobResults | undefined> {
    const state = getOccurrenceState(taskInstance);
    if (!isPending(state)) {
      return undefined;
    }
    if (!isSameOccurrence(state, taskInstance)) {
      await this.failPendingReport(state);
      taskInstance.state = {};
      return undefined;
    }

    const { reportId: jobId, reportIndex: index } = state;
    try {
      const report = await this.claimJob(
        { id: jobId, index },
        isNewAttempt(state, taskInstance.attempts)
      );
      return { jobId, report, task: report.toReportTaskJSON(), scheduledReport };
    } catch (failedToResume) {
      if (failedToResume instanceof InterruptedReportError) {
        const { report, message } = failedToResume;
        this.logger.warn(
          `${message}, most likely because Kibana stopped unexpectedly. It will not be generated again until its next scheduled run.`,
          { tags: [jobId] }
        );
        const task = report.toReportTaskJSON();
        return { jobId, report, task, scheduledReport, isInterrupted: true };
      }
      // Finished if Kibana stopped before the task saved that, or deleted. Neither runs again.
      if (
        failedToResume instanceof ReportAlreadyFinishedError ||
        failedToResume?.meta?.statusCode === 404
      ) {
        return { jobId, isAlreadyFinished: true };
      }
      throw failedToResume;
    }
  }

  /**
   * Task Manager reruns a scheduled report whose run was cut short by Kibana stopping, and that
   * run left its report processing. Failing to look for it must not cost the schedule a run.
   */
  private async findInterruptedReport(
    scheduledReport: SavedObject<ScheduledReportType>,
    runAt: Date
  ): Promise<SavedReport | undefined> {
    try {
      if (!(await this.isAbandonedWhenInterrupted(scheduledReport.attributes.jobType))) {
        return undefined;
      }
      const store = await this.opts.reporting.getStore();
      return await store.findInterruptedScheduledReport({
        scheduledReportId: scheduledReport.id,
        runAt,
      });
    } catch (failedToFind) {
      errorLogger(
        this.logger,
        `Error in finding an interrupted run of scheduled report ${scheduledReport.id}`,
        failedToFind
      );
      return undefined;
    }
  }

  /** Fails the report of an earlier occurrence, which will not run again. */
  private async failPendingReport({ reportId, reportIndex }: PendingOccurrence) {
    try {
      const store = await this.opts.reporting.getStore();
      const report = await store.findReportFromTask({ id: reportId, index: reportIndex });
      if (report.status === JOB_STATUS.PROCESSING || report.status === JOB_STATUS.PENDING) {
        await this.saveExecutionError(report, new QueueTimeoutError(), true);
      }
    } catch (failedToFail) {
      errorLogger(this.logger, `Could not fail the pending report ${reportId}`, failedToFail, [
        reportId,
      ]);
    }
  }

  protected getMaxRenderAttempts() {
    return this.opts.config.capture.maxAttempts ?? 1;
  }

  protected getHandBackResult(
    { runAt, state }: HandBackResult,
    report: SavedReport,
    taskInstance: ConcreteTaskInstance
  ): HandBackResult {
    const occurrence: ScheduledOccurrenceState = {
      ...state,
      reportId: report._id,
      reportIndex: report._index,
      // The task's runAt moves on a reschedule; the report's created_at is the occurrence.
      occurrenceRunAt:
        getOccurrenceState(taskInstance).occurrenceRunAt ?? new Date(report.created_at).getTime(),
      resumeAt: runAt.getTime(),
    };
    return { runAt, state: { ...occurrence } };
  }

  /** Hands the schedule back its next occurrence, which a reschedule of this one could have moved. */
  protected async getFinishedRunResult(taskInstance: ConcreteTaskInstance) {
    const { occurrenceRunAt } = getOccurrenceState(taskInstance);
    if (occurrenceRunAt === undefined || !taskInstance.schedule) {
      return { state: {} };
    }
    const occurrenceDate = new Date(occurrenceRunAt);
    const next = calculateNextRunAtFromSchedule({
      schedule: taskInstance.schedule,
      startDate: occurrenceDate,
      previousRunAt: occurrenceDate,
    });
    return { state: {}, runAt: new Date(next) };
  }

  protected getMaxAttempts() {
    const maxAttempts = this.opts.config.capture.maxAttempts ?? 1;
    return {
      maxTaskAttempts: 1,
      maxRetries: maxAttempts - 1,
    };
  }

  protected async notify(
    report: SavedReport,
    taskInstance: ConcreteTaskInstance,
    output: TaskRunResult,
    byteSize: number,
    scheduledReport?: SavedObject<ScheduledReportType>,
    spaceId?: string
  ): Promise<void> {
    try {
      const { params } = taskInstance;
      // The occurrence, which the task's runAt is not once a run was rescheduled.
      const { occurrenceRunAt } = getOccurrenceState(taskInstance);
      const runAt = occurrenceRunAt === undefined ? taskInstance.runAt : new Date(occurrenceRunAt);
      const task = params as ScheduledReportTaskParams;
      if (!scheduledReport) {
        const internalSoClient = await this.opts.reporting.getInternalSoClient();
        scheduledReport = await internalSoClient.get<ScheduledReportType>(
          SCHEDULED_REPORT_SAVED_OBJECT_TYPE,
          task.id,
          { namespace: spaceId }
        );
      }

      const { notification } = scheduledReport.attributes;
      if (notification && notification.email) {
        if (byteSize > MAX_ATTACHMENT_SIZE) {
          throw new Error('The report is larger than the 10MB limit.');
        }
        if (!this.emailNotificationService) {
          throw new Error('Reporting notification service has not been initialized.');
        }

        const email = notification.email;
        const title = scheduledReport.attributes.title;
        const extension = this.getJobContentExtension(report.jobtype);
        const filename = `${title}-${runAt.toISOString()}.${extension}`;
        const templateVariables = {
          title,
          filename,
          objectType: scheduledReport.attributes.meta.objectType,
          date: runAt.toISOString(),
        } satisfies ScheduledReportTemplateVariables;
        const subject = renderMustacheString(
          this.logger,
          email.subject ?? SCHEDULED_REPORT_FORM_EMAIL_SUBJECT_DEFAULT_VALUE,
          templateVariables,
          'none'
        );
        const message = renderMustacheString(
          this.logger,
          email.message ?? SCHEDULED_REPORT_FORM_EMAIL_MESSAGE_DEFAULT_VALUE,
          templateVariables,
          'markdown'
        );

        await this.emailNotificationService.notify({
          reporting: this.opts.reporting,
          index: report._index,
          id: report._id,
          filename,
          contentType: output.content_type,
          relatedObject: {
            id: scheduledReport.id,
            type: scheduledReport.type,
            namespace: spaceId,
          },
          emailParams: {
            to: email.to,
            cc: email.cc,
            bcc: email.bcc,
            subject,
            message,
            spaceId,
          },
        });

        // event tracking of successful notification
        const eventTracker = this.getEventTracker(report);
        eventTracker?.completeNotification({
          byteSize,
          scheduledTaskId: report.scheduled_report_id,
          scheduleType: ScheduleType.SCHEDULED,
        });
      }
    } catch (error) {
      const message = `Error sending notification for scheduled report: ${error.message}`;
      // event tracking of successful notification
      const eventTracker = this.getEventTracker(report);
      eventTracker?.failedNotification({
        byteSize,
        scheduledTaskId: report.scheduled_report_id,
        scheduleType: ScheduleType.SCHEDULED,
        errorMessage: message,
      });
      this.saveExecutionWarning(
        report,
        {
          ...output,
          size: byteSize,
        },
        message
      ).catch((failedToSaveWarning) => {
        errorLogger(
          this.logger,
          `Error in saving execution warning ${report._id}`,
          failedToSaveWarning,
          [report._id]
        );
      });
    }
  }

  public getTaskDefinition() {
    const queueTimeout = this.getQueueTimeoutAsInterval();
    const maxConcurrency = this.getMaxConcurrency();

    return {
      type: SCHEDULED_REPORTING_EXECUTE_TYPE,
      title: 'Reporting: execute scheduled job',
      createTaskRunner: this.getTaskRunner(),
      timeout: queueTimeout,
      maxConcurrency,
      stateSchemaByVersion: scheduledTaskStateSchemaByVersion,
    };
  }

  public async scheduleTask(
    request: KibanaRequest,
    params: ScheduledReportTaskParamsWithoutSpaceId
  ) {
    const spaceId = this.opts.reporting.getSpaceId(request, this.logger);
    const taskInstance: ScheduledReportTaskInstance = {
      id: params.id,
      taskType: SCHEDULED_REPORTING_EXECUTE_TYPE,
      state: {},
      params: {
        id: params.id,
        spaceId: spaceId || DEFAULT_SPACE_ID,
        jobtype: params.jobtype,
      },
      schedule: params.schedule,
    };
    return await this.getTaskManagerStart().schedule(taskInstance, { request });
  }
}
