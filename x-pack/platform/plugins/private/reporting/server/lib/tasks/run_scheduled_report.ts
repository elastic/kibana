/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest, SavedObject } from '@kbn/core/server';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';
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
import { mapToReportingError } from '../../../common/errors/map_to_reporting_error';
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
import { IncompleteSearchError } from '../store/incomplete_search_error';
import { ScheduledReport } from '../store/scheduled_report';
import { InterruptedReportError } from './interrupted_report_error';
import { NoAttemptsLeftError } from './no_attempts_left_error';
import { ReportAlreadyFinishedError } from './report_already_finished_error';
import { scheduledTaskStateSchemaByVersion } from './scheduled_task_state';
import type { ScheduledOccurrenceState } from './render_retry';
import { isNewAttempt } from './render_retry';
import { UnsavedFailureError } from './unsaved_failure_error';
import type { ScheduledReportTemplateVariables, ScheduledReportType } from '../../types';

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10mb
/** How long saving a final failure is tried. */
const MAX_UNSAVED_FAILURE_MS = 5 * 60_000;
/** How long a failed search for an earlier run's report is repeated, at least. */
const MIN_SEARCH_MS = 5 * 60_000;

type PendingOccurrence = ScheduledOccurrenceState &
  Required<Pick<ScheduledOccurrenceState, 'reportId' | 'reportIndex' | 'occurrenceRunAt'>>;

const getOccurrenceState = ({ state }: ConcreteTaskInstance): ScheduledOccurrenceState =>
  state ?? {};

const isPending = (state: ScheduledOccurrenceState): state is PendingOccurrence =>
  Boolean(state.reportId && state.reportIndex && state.occurrenceRunAt !== undefined);

/** False once a schedule edit, or Task Manager after a failed run, moved the task on. */
const isSameOccurrence = (state: ScheduledOccurrenceState, { runAt }: ConcreteTaskInstance) =>
  state.resumeAt === runAt.getTime();

const isTooOld = (occurrenceRunAt: number) => Date.now() - occurrenceRunAt >= MAX_REPORT_AGE_MS;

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
    const { params: scheduledReportTaskParams } = taskInstance;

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

      const settled = await this.settlePendingReport(taskInstance);
      if (settled) {
        return settled;
      }

      const internalSoClient = await this.opts.reporting.getInternalSoClient();
      scheduledReport = await internalSoClient.get<ScheduledReportType>(
        SCHEDULED_REPORT_SAVED_OBJECT_TYPE,
        scheduledReportId,
        { namespace: reportSpaceId }
      );

      const store = await this.opts.reporting.getStore();

      const resumed = await this.resumeOccurrence(taskInstance, scheduledReport);
      if (resumed) {
        return resumed;
      }

      // The task's runAt, unless a reschedule moved it before the occurrence's report went missing.
      const { occurrenceRunAt } = getOccurrenceState(taskInstance);
      const startedAt =
        occurrenceRunAt === undefined ? taskInstance.runAt : new Date(occurrenceRunAt);

      const interruptedReport = await this.findInterruptedReport(scheduledReport, startedAt);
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
          runAt: startedAt,
          maxAttempts: this.getMaxRenderAttempts(),
          kibanaId: this.kibanaId!,
          kibanaName: this.kibanaName!,
          queueTimeout: this.getQueueTimeout().asMilliseconds(),
          scheduledReport,
          spaceId: reportSpaceId,
        })
      );

      // event tracking of claimed job; a resumed report was tracked when it was claimed
      const eventTracker = this.getEventTracker(report);
      const timeSinceCreation = Date.now() - new Date(report.created_at).valueOf();
      eventTracker?.claimJob({
        timeSinceCreation,
        scheduledTaskId: report.scheduled_report_id,
        scheduleType: ScheduleType.SCHEDULED,
      });

      jobId = report._id;
      if (!jobId) {
        throw new Error(`Unable to store report document in ReportingStore`);
      }
    } catch (failedToClaim) {
      // error claiming report - log the error
      errorLogger(
        this.logger,
        `Error in running scheduled report ${scheduledReportId}`,
        failedToClaim
      );

      // Otherwise the pending report would stay processing until the schedule's next occurrence.
      const state = getOccurrenceState(taskInstance);
      if (
        state.occurrenceRunAt !== undefined &&
        isSameOccurrence(state, taskInstance) &&
        !SavedObjectsErrorHelpers.isNotFoundError(failedToClaim)
      ) {
        const { occurrenceRunAt, searchUntil = occurrenceRunAt + MAX_REPORT_AGE_MS } = state;
        let claimRetry: HandBackResult | undefined;
        if (Date.now() < searchUntil) {
          const retryAt = Date.now() + TIME_BETWEEN_ATTEMPTS;
          const nextRunAt = this.getNextRunAt(taskInstance, { ...state, occurrenceRunAt });
          claimRetry = {
            runAt: new Date(retryAt),
            state: { ...state, resumeAt: retryAt, nextRunAt },
          };
        } else if (isPending(state)) {
          claimRetry = this.getUnsavedFailureRetry(new QueueTimeoutError(), state, taskInstance);
        }
        if (claimRetry) {
          return { jobId: state.reportId ?? scheduledReportId, claimRetry };
        }
        // Throwing would make Task Manager count the next occurrence from this run.
        return {
          jobId: state.reportId ?? scheduledReportId,
          isAlreadyFinished: true,
          finalError: failedToClaim,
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

  /**
   * Fails a pending report that must not run again: it failed before, is too old, or belongs to an
   * earlier occurrence. Does not need the schedule, so it still works when that can not be read.
   * Undefined if the run should go on.
   */
  private async settlePendingReport(
    taskInstance: ConcreteTaskInstance
  ): Promise<PrepareJobResults | undefined> {
    const state = getOccurrenceState(taskInstance);
    const isExpectedRun = isSameOccurrence(state, taskInstance);
    if (isExpectedRun && state.dueRunAt === undefined) {
      if (isPending(state) && state.unsavedFailure) {
        return await this.failAndFinish(
          state,
          new UnsavedFailureError(state.unsavedFailure),
          taskInstance
        );
      }
      if (isPending(state) && isTooOld(state.occurrenceRunAt)) {
        return await this.failAndFinish(state, new QueueTimeoutError(), taskInstance);
      }
      return undefined;
    }

    // The report is of an earlier occurrence. `dueRunAt` is set if the last run could not fail it.
    const occurrenceRunAt = (isExpectedRun && state.dueRunAt) || taskInstance.runAt.getTime();
    const due = { occurrenceRunAt, nextRunAt: isExpectedRun ? state.nextRunAt : undefined };
    if (isPending(state)) {
      try {
        await this.failPendingReport(
          state,
          state.unsavedFailure
            ? new UnsavedFailureError(state.unsavedFailure)
            : new QueueTimeoutError()
        );
      } catch (failedToFail) {
        if (isRetryableEsClientError(failedToFail) && !isTooOld(occurrenceRunAt)) {
          const retryAt = Date.now() + TIME_BETWEEN_ATTEMPTS;
          return {
            jobId: state.reportId,
            claimRetry: {
              runAt: new Date(retryAt),
              state: {
                ...state,
                resumeAt: retryAt,
                dueRunAt: occurrenceRunAt,
                nextRunAt: this.getNextRunAt(taskInstance, due),
              },
            },
          };
        }
      }
    }
    taskInstance.state = isExpectedRun ? { ...due, resumeAt: state.resumeAt } : {};
    return undefined;
  }

  /** Finishes the occurrence with a failed report, or has the next run save the failure. */
  private async failAndFinish(
    pending: PendingOccurrence,
    error: Error,
    taskInstance: ConcreteTaskInstance
  ): Promise<PrepareJobResults> {
    const { reportId: jobId } = pending;
    try {
      const isFailed = await this.failPendingReport(pending, error);
      return { jobId, isAlreadyFinished: true, ...(isFailed ? { finalError: error } : {}) };
    } catch {
      const claimRetry = this.getUnsavedFailureRetry(error, pending, taskInstance);
      return {
        jobId,
        ...(claimRetry ? { claimRetry } : { isAlreadyFinished: true, finalError: error }),
      };
    }
  }

  /**
   * Claims the report an earlier run of this occurrence left unfinished. Undefined if there is none
   * and the run should create one.
   */
  private async resumeOccurrence(
    taskInstance: ConcreteTaskInstance,
    scheduledReport: SavedObject<ScheduledReportType>
  ): Promise<PrepareJobResults | undefined> {
    const state = getOccurrenceState(taskInstance);
    let pending = isPending(state) ? state : undefined;
    if (!pending) {
      const {
        occurrenceRunAt = taskInstance.runAt.getTime(),
        searchUntil,
        nextRunAt: knownNextRunAt,
      } = state;
      const nextRunAt = this.getNextRunAt(taskInstance, {
        occurrenceRunAt,
        nextRunAt: knownNextRunAt,
      });
      // Kept for a new report too, as the next occurrence can come due while it renders.
      taskInstance.state = { ...state, nextRunAt };
      try {
        const orphan = await this.findOrphanedOccurrence(
          scheduledReport,
          new Date(occurrenceRunAt),
          taskInstance.runAt
        );
        pending = orphan && { ...orphan, nextRunAt };
      } catch (failedToFind) {
        // Without an answer, a new report could be the second one of the occurrence.
        if (
          failedToFind instanceof IncompleteSearchError ||
          isRetryableEsClientError(failedToFind)
        ) {
          return this.getSearchRetry(failedToFind, taskInstance, scheduledReport.id, {
            occurrenceRunAt,
            searchUntil,
            nextRunAt,
          });
        }
      }
    }
    if (!pending) {
      return undefined;
    }

    // The rest of the run reads the occurrence from here.
    taskInstance.state = pending;
    const { reportId, reportIndex } = pending;
    if (isTooOld(pending.occurrenceRunAt)) {
      return await this.failAndFinish(pending, new QueueTimeoutError(), taskInstance);
    }

    try {
      const report = await this.claimJob(
        { id: reportId, index: reportIndex },
        isNewAttempt(pending, taskInstance.attempts)
      );
      return { jobId: reportId, report, task: report.toReportTaskJSON(), scheduledReport };
    } catch (failedToResume) {
      if (failedToResume instanceof InterruptedReportError) {
        const { report, message } = failedToResume;
        this.logger.warn(
          `${message}, most likely because Kibana stopped unexpectedly. It will not be generated again until its next scheduled run.`,
          { tags: [reportId] }
        );
        return {
          jobId: reportId,
          report,
          task: report.toReportTaskJSON(),
          scheduledReport,
          isInterrupted: true,
        };
      }
      if (failedToResume instanceof ReportAlreadyFinishedError) {
        // Kibana stopped before the task saved that. Another run would send a second email.
        return { jobId: reportId, isAlreadyFinished: true };
      }
      if (failedToResume instanceof NoAttemptsLeftError) {
        return await this.failAndFinish(pending, failedToResume, taskInstance);
      }
      if (failedToResume?.meta?.statusCode !== 404) {
        throw failedToResume;
      }
      errorLogger(
        this.logger,
        `Could not resume report ${reportId} of scheduled report ${scheduledReport.id}`,
        failedToResume
      );
      const { occurrenceRunAt, resumeAt, firstRunAt, nextRunAt } = pending;
      taskInstance.state = { occurrenceRunAt, resumeAt, firstRunAt, nextRunAt };
      return undefined;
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

  /** A run cut short before its hand-back was saved leaves its report processing, but no state. */
  private async findOrphanedOccurrence(
    scheduledReport: SavedObject<ScheduledReportType>,
    runAt: Date,
    taskRunAt: Date
  ): Promise<PendingOccurrence | undefined> {
    try {
      if (!(await this.isRenderedByService(scheduledReport.attributes.jobType))) {
        return undefined;
      }
      const store = await this.opts.reporting.getStore();
      const orphan = await store.findInterruptedScheduledReport({
        scheduledReportId: scheduledReport.id,
        runAt,
      });
      return (
        orphan && {
          reportId: orphan._id,
          reportIndex: orphan._index,
          occurrenceRunAt: runAt.getTime(),
          resumeAt: taskRunAt.getTime(),
          ...(orphan.started_at ? { firstRunAt: new Date(orphan.started_at).getTime() } : {}),
        }
      );
    } catch (failedToFind) {
      errorLogger(
        this.logger,
        `Error in finding an orphaned run of scheduled report ${scheduledReport.id}`,
        failedToFind
      );
      throw failedToFind;
    }
  }

  /** Searches again shortly, or gives the occurrence up once that has gone on for too long. */
  private getSearchRetry(
    error: Error,
    taskInstance: ConcreteTaskInstance,
    jobId: string,
    {
      occurrenceRunAt,
      searchUntil = Math.max(occurrenceRunAt + MAX_REPORT_AGE_MS, Date.now() + MIN_SEARCH_MS),
      nextRunAt,
    }: { occurrenceRunAt: number; searchUntil?: number; nextRunAt?: number }
  ): PrepareJobResults {
    const occurrence = { occurrenceRunAt, searchUntil, nextRunAt };
    if (Date.now() >= searchUntil) {
      taskInstance.state = occurrence;
      return { jobId, isAlreadyFinished: true, finalError: error };
    }
    const retryAt = Date.now() + TIME_BETWEEN_ATTEMPTS;
    return {
      jobId,
      claimRetry: { runAt: new Date(retryAt), state: { ...occurrence, resumeAt: retryAt } },
    };
  }

  /** Fails a report that will not run again. False if it had already finished, or is gone. */
  private async failPendingReport(
    { reportId, reportIndex }: PendingOccurrence,
    error: Error
  ): Promise<boolean> {
    try {
      const store = await this.opts.reporting.getStore();
      const report = await store.findReportFromTask({ id: reportId, index: reportIndex });
      if (report.status !== JOB_STATUS.PROCESSING && report.status !== JOB_STATUS.PENDING) {
        return false;
      }
      await this.saveExecutionError(report, error, true);
      return true;
    } catch (failedToFail) {
      errorLogger(this.logger, `Could not fail the pending report ${reportId}`, failedToFail, [
        reportId,
      ]);
      if (failedToFail?.meta?.statusCode === 404) {
        return false;
      }
      throw failedToFail;
    }
  }

  private getUnsavedFailureRetry(
    error: Error,
    occurrence: PendingOccurrence,
    taskInstance: ConcreteTaskInstance
  ): HandBackResult | undefined {
    const now = Date.now();
    const reportingError = mapToReportingError(error);
    const unsavedFailure = occurrence.unsavedFailure ?? {
      code: reportingError.code,
      details: reportingError.details,
      friendlyMessage: reportingError.humanFriendlyMessage?.(),
      failedAt: now,
    };
    if (now - unsavedFailure.failedAt >= MAX_UNSAVED_FAILURE_MS) {
      return undefined;
    }
    const retryAt = now + TIME_BETWEEN_ATTEMPTS;
    return {
      runAt: new Date(retryAt),
      state: {
        ...occurrence,
        resumeAt: retryAt,
        unsavedFailure,
        nextRunAt: this.getNextRunAt(taskInstance, occurrence),
      },
    };
  }

  protected getUnsavedFailureResult(
    error: Error,
    report: SavedReport,
    taskInstance: ConcreteTaskInstance
  ): HandBackResult | undefined {
    const { occurrenceRunAt = new Date(report.created_at).getTime(), ...state } =
      getOccurrenceState(taskInstance);
    return this.getUnsavedFailureRetry(
      error,
      { ...state, occurrenceRunAt, reportId: report._id, reportIndex: report._index },
      taskInstance
    );
  }

  protected isRescheduledOccurrence(taskInstance: ConcreteTaskInstance) {
    return getOccurrenceState(taskInstance).occurrenceRunAt !== undefined;
  }

  protected getMaxRenderAttempts() {
    return this.opts.config.capture.maxAttempts ?? 1;
  }

  protected async resumesAfterShutdown(jobType: string) {
    return await this.isRenderedByService(jobType);
  }

  protected getHandBackResult(
    { runAt, state }: HandBackResult,
    report: SavedReport,
    taskInstance: ConcreteTaskInstance
  ): HandBackResult {
    // The task's runAt moves on a reschedule; the report's created_at is the occurrence.
    const { occurrenceRunAt = new Date(report.created_at).getTime(), nextRunAt } =
      getOccurrenceState(taskInstance);
    const occurrence: ScheduledOccurrenceState = {
      ...state,
      reportId: report._id,
      reportIndex: report._index,
      occurrenceRunAt,
      resumeAt: runAt.getTime(),
      nextRunAt: this.getNextRunAt(taskInstance, { occurrenceRunAt, nextRunAt }),
    };
    return { runAt, state: { ...occurrence } };
  }

  /** Hands the schedule back its next occurrence, which a reschedule of this one could have moved. */
  protected async getFinishedRunResult(taskInstance: ConcreteTaskInstance) {
    const { occurrenceRunAt, nextRunAt } = getOccurrenceState(taskInstance);
    if (occurrenceRunAt === undefined) {
      return { state: {} };
    }
    const next = this.getNextRunAt(taskInstance, { occurrenceRunAt, nextRunAt });
    return { state: {}, ...(next === undefined ? {} : { runAt: new Date(next) }) };
  }

  /** Once known it is kept: calculated again later, it would skip an occurrence due by then. */
  private getNextRunAt(
    { schedule }: ConcreteTaskInstance,
    { occurrenceRunAt, nextRunAt }: { occurrenceRunAt: number; nextRunAt?: number }
  ) {
    if (nextRunAt !== undefined || !schedule) {
      return nextRunAt;
    }
    const occurrenceDate = new Date(occurrenceRunAt);
    return calculateNextRunAtFromSchedule({
      schedule,
      startDate: occurrenceDate,
      previousRunAt: occurrenceDate,
    });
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
