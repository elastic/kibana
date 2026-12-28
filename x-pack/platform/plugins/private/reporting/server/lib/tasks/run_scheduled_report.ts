/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { KibanaRequest, SavedObject } from '@kbn/core/server';
import type { TaskRunResult } from '@kbn/reporting-common/types';
import type { ConcreteTaskInstance, TaskInstance } from '@kbn/task-manager-plugin/server';
import { calculateNextRunAtFromSchedule } from '@kbn/task-manager-plugin/server';

import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { ScheduleType } from '@kbn/reporting-server';
import { renderMustacheString } from '@kbn/actions-plugin/server/lib/mustache_renderer';
import { EXPORT_TYPE_SCHEDULED, QueueTimeoutError } from '@kbn/reporting-common';
import {
  SCHEDULED_REPORT_FORM_EMAIL_MESSAGE_DEFAULT_VALUE,
  SCHEDULED_REPORT_FORM_EMAIL_SUBJECT_DEFAULT_VALUE,
} from '../../../common/translations';
import type { ScheduledReportTaskParams, ScheduledReportTaskParamsWithoutSpaceId } from '.';
import { SCHEDULED_REPORTING_EXECUTE_TYPE } from '.';
import type { SavedReport } from '../store';
import { errorLogger } from './error_logger';
import { SCHEDULED_REPORT_SAVED_OBJECT_TYPE } from '../../saved_objects';
import type { PrepareJobResults } from './run_report';
import { RunReportTask } from './run_report';
import { ScheduledReport } from '../store/scheduled_report';
import { InterruptedReportError } from './interrupted_report_error';
import { ReportAlreadyFinishedError } from './report_already_finished_error';
import { scheduledTaskStateSchemaByVersion } from './scheduled_task_state';
import type { ScheduledOccurrenceState } from './render_retry';
import { isNewAttempt } from './render_retry';
import type { ScheduledReportTemplateVariables, ScheduledReportType } from '../../types';

const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024; // 10mb
/** Page-render-service gives up on a report this long after its occurrence. */
const MAX_OCCURRENCE_AGE_MS = 10 * 60_000;
/**
 * A wait that goes on hands back within about a minute. An occurrence past the ceiling that has not
 * run for this long stopped waiting, for instance because the schedule was disabled.
 */
const MAX_RESUME_GAP_MS = 5 * 60_000;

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
    let occurrence = taskInstance.state as ScheduledOccurrenceState | undefined;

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

      // A run that follows a hand-back resumes its report instead of starting another occurrence.
      let startedAt = taskInstance.runAt;
      if (!occurrence?.reportId) {
        // A hand-back whose state was never saved (the run timed out, or Kibana stopped) left its
        // report processing. Resume it rather than starting a second report for the occurrence.
        const orphan = await this.findOrphanedRenderReport(scheduledReport, startedAt);
        if (orphan) {
          occurrence = {
            ...occurrence,
            reportId: orphan._id,
            reportIndex: orphan._index,
            // No `lastRunAt`: when the run was cut short is unknown, so the occurrence's own age
            // stands in for it below.
            occurrenceRunAt: startedAt.getTime(),
          };
        }
      }
      let resumable = Boolean(occurrence?.reportId && occurrence.reportIndex);
      const now = Date.now();
      const occurrenceAge = now - (occurrence?.occurrenceRunAt ?? 0);
      const gapSinceLastRun = now - (occurrence?.lastRunAt ?? occurrence?.occurrenceRunAt ?? 0);
      if (
        resumable &&
        occurrenceAge >= MAX_OCCURRENCE_AGE_MS &&
        gapSinceLastRun >= MAX_RESUME_GAP_MS
      ) {
        // The wait for this occurrence is over, for instance because the schedule was disabled
        // during it. Rendering it now would produce a report for a time window long past. A
        // younger occurrence resumes however long Task Manager took to come back to it, and one
        // that is old but still handing back is ended by page-render-service's own ceiling.
        await this.expireOccurrence(occurrence!);
        taskInstance.state = {};
        resumable = false;
        // The task's runAt is still the old occurrence, which would start the new report past
        // its ceiling and give its notification the old date.
        startedAt = new Date(Date.now());
        taskInstance.runAt = startedAt;
      }
      if (resumable) {
        try {
          report = await this.claimJob(
            { id: occurrence!.reportId!, index: occurrence!.reportIndex! },
            isNewAttempt(occurrence, taskInstance.attempts)
          );
        } catch (failedToResume) {
          if (failedToResume instanceof InterruptedReportError) {
            this.logger.warn(
              `${failedToResume.message}, most likely because Kibana stopped unexpectedly. It will not be generated again until its next scheduled run.`,
              { tags: [failedToResume.report._id] }
            );
            return {
              jobId: failedToResume.report._id,
              report: failedToResume.report,
              task: failedToResume.report.toReportTaskJSON(),
              scheduledReport,
              isInterrupted: true,
            };
          }
          if (
            failedToResume instanceof ReportAlreadyFinishedError &&
            taskInstance.runAt.getTime() - (occurrence!.occurrenceRunAt ?? 0) <
              MAX_OCCURRENCE_AGE_MS
          ) {
            // An earlier run finished this occurrence but Kibana stopped before the task saved
            // that. Doing it again would send the notification twice.
            return { jobId: occurrence!.reportId!, isAlreadyFinished: true };
          }
          // The report is gone or was finished for an earlier occurrence: this run starts a new one.
          const isMissing =
            (failedToResume as { meta?: { statusCode?: number } })?.meta?.statusCode === 404;
          if (!(failedToResume instanceof ReportAlreadyFinishedError) && !isMissing) {
            throw failedToResume;
          }
          errorLogger(
            this.logger,
            `Could not resume report ${occurrence!.reportId} of scheduled report ${scheduledReportId}`,
            failedToResume
          );
          taskInstance.state = {};
        }
      }

      if (!report) {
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
      }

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
    }

    return {
      jobId: jobId!,
      report,
      task: report?.toReportTaskJSON(),
      scheduledReport,
    };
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

  private async findOrphanedRenderReport(
    scheduledReport: SavedObject<ScheduledReportType>,
    runAt: Date
  ): Promise<SavedReport | undefined> {
    try {
      if (!(await this.isRenderedByService(scheduledReport.attributes.jobType))) {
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
        `Error in finding an orphaned run of scheduled report ${scheduledReport.id}`,
        failedToFind
      );
      return undefined;
    }
  }

  /** Fails the report of an occurrence that was never finished, so it does not stay processing. */
  private async expireOccurrence({ reportId, reportIndex }: ScheduledOccurrenceState) {
    try {
      const store = await this.opts.reporting.getStore();
      const stale = await store.findReportFromTask({ id: reportId!, index: reportIndex! });
      if (stale.status === 'processing' || stale.status === 'pending') {
        await this.saveExecutionError(stale, new QueueTimeoutError(), true);
      }
    } catch (failedToExpire) {
      errorLogger(this.logger, `Could not fail the stale report ${reportId}`, failedToExpire, [
        reportId!,
      ]);
    }
  }

  protected getMaxRenderAttempts() {
    return this.opts.config.capture.maxAttempts ?? 1;
  }

  protected getHandBackState(
    state: Record<string, unknown>,
    report: SavedReport,
    taskInstance: ConcreteTaskInstance
  ): ScheduledOccurrenceState & Record<string, unknown> {
    const occurrence = taskInstance.state as ScheduledOccurrenceState | undefined;
    return {
      ...state,
      reportId: report._id,
      reportIndex: report._index,
      // The task's runAt moves on a reschedule; the report's created_at is the occurrence.
      occurrenceRunAt: occurrence?.occurrenceRunAt ?? new Date(report.created_at).getTime(),
      lastRunAt: Date.now(),
    };
  }

  /** Hands the schedule back its next occurrence, which a reschedule of this one could have moved. */
  protected async getFinishedRunResult(
    _report: SavedReport | undefined,
    taskInstance: ConcreteTaskInstance
  ) {
    const occurrenceRunAt = (taskInstance.state as ScheduledOccurrenceState | undefined)
      ?.occurrenceRunAt;
    if (occurrenceRunAt === undefined || !taskInstance.schedule) {
      return { state: {} };
    }
    if (await this.isScheduleEdited(taskInstance)) {
      // Task Manager sets the next run from the edited schedule when none is returned.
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

  private async isScheduleEdited(taskInstance: ConcreteTaskInstance): Promise<boolean> {
    try {
      const taskManager = await this.opts.reporting.getTaskManager();
      const live = await taskManager.get(taskInstance.id);
      return !isEqual(live.schedule, taskInstance.schedule);
    } catch (failedToGet) {
      errorLogger(this.logger, `Error in reading task ${taskInstance.id}`, failedToGet);
      return false;
    }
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
      const occurrenceRunAt = (taskInstance.state as ScheduledOccurrenceState | undefined)
        ?.occurrenceRunAt;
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
