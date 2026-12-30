/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import apm from 'elastic-apm-node';
import moment from 'moment';
import { withTimeout } from '@kbn/std';
import * as Rx from 'rxjs';
import type { Writable } from 'stream';
import type { FakeRawRequest, Headers } from '@kbn/core-http-server';
import type { UpdateResponse } from '@elastic/elasticsearch/lib/api/types';
import type { KibanaRequest, Logger, SavedObject } from '@kbn/core/server';
import { isExternalUiamCredential, markExternalUiamCredential } from '@kbn/core-security-server';
import type { ReportingError } from '@kbn/reporting-common';
import {
  CancellationToken,
  ExportTypeUnavailableError,
  JOB_STATUS,
  KibanaShuttingDownError,
  KibanaStoppedUnexpectedlyError,
  MissingAuthenticationError,
  numberToDuration,
  QueueTimeoutError,
  RenderRetryAction,
  RenderServiceError,
} from '@kbn/reporting-common';
import type {
  ExecutionError,
  ReportDocument,
  ReportOutput,
  ReportSource,
  TaskInstanceFields,
  TaskRunResult,
} from '@kbn/reporting-common/types';
import { ScheduleType, decryptJobHeaders, type ReportingConfigType } from '@kbn/reporting-server';
import {
  throwRetryableError,
  throwUnrecoverableError,
  TaskErrorSource,
  createTaskRunError,
  type ConcreteTaskInstance,
  type RunContext,
  type TaskManagerStartContract,
  type TaskRegisterDefinition,
  type TaskRunCreatorFunction,
} from '@kbn/task-manager-plugin/server';

import type { ExportTypesRegistry } from '@kbn/reporting-server/export_types_registry';
import { kibanaRequestFactory } from '@kbn/core-http-server-utils';
import { brandSpaceId, DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { isNumber } from 'lodash';
import { PDF_JOB_TYPE } from '@kbn/reporting-export-types-pdf-common';
import { USES_HEADLESS_JOB_TYPES } from '../../../common/constants';
import { mapToReportingError } from '../../../common/errors/map_to_reporting_error';
import type { ReportTaskParams, ReportingTask } from '.';
import { FORCE_TIMEOUT_GRACE_PERIOD, ReportingTaskStatus, TIME_BETWEEN_ATTEMPTS } from '.';
import type { ReportingCore } from '../..';
import type { EventTracker } from '../../usage';
import { Report, SavedReport } from '../store';
import type {
  ReportFailedFields,
  ReportProcessingFields,
  ReportWarningFields,
} from '../store/store';
import { InterruptedReportError } from './interrupted_report_error';
import { NoAttemptsLeftError } from './no_attempts_left_error';
import { ReportAlreadyFinishedError } from './report_already_finished_error';
import { errorLogger } from './error_logger';
import { finishedWithNoPendingCallbacks, getContentStream } from '../content_stream';
import type { EmailNotificationService } from '../../services/notifications/email_notification_service';
import type { ScheduledReportType } from '../../types';
import { retryOnError } from '../retry_on_error';
import { isNonRetryableError } from '../is_non_retryable_error';
import type { RenderRetryState } from './render_retry';
import { attemptsMade, decideRenderRetry } from './render_retry';
import { reportingTelemetry } from './reporting_telemetry';

type CompletedReportOutput = Omit<ReportOutput, 'content'>;

// The legacy PDF export is still available outside serverless, and renders in the browser too.
const BROWSER_RENDERED_JOB_TYPES: string[] = [...USES_HEADLESS_JOB_TYPES, PDF_JOB_TYPE];

interface PerformJobOpts {
  task: ReportTaskParams;
  taskInstanceFields: TaskInstanceFields;
  fakeRequest?: KibanaRequest;
  cancellationToken: CancellationToken;
  stream: Writable;
}

interface GetHeadersOpts {
  encryptedHeaders?: string;
  requestFromTask?: KibanaRequest;
  spaceId: string | undefined;
}

function isOutput(output: CompletedReportOutput | Error): output is CompletedReportOutput {
  return (output as CompletedReportOutput).size != null;
}

function parseError(error: unknown): ExecutionError | unknown {
  if (error instanceof Error) {
    return {
      name: error.constructor.name,
      message: error.message,
      stack: error.stack,
      cause: error.cause,
    };
  }
  return error;
}

export interface ConstructorOpts {
  config: ReportingConfigType;
  logger: Logger;
  reporting: ReportingCore;
}

export interface PrepareJobResults {
  jobId: string;
  report?: SavedReport;
  task?: ReportTaskParams;
  scheduledReport?: SavedObject<ScheduledReportType>;
  /** True when `report` is one that an earlier attempt left without an outcome, and must not run. */
  isInterrupted?: boolean;
  /** Set when the report was not claimed because it has already completed or failed. */
  isAlreadyFinished?: boolean;
  /** Why `prepareJob` failed the report itself. Only set with `isAlreadyFinished`. */
  finalError?: Error;
  /** Set when a pending report could not be claimed for now, and the task should try again. */
  claimRetry?: HandBackResult;
}

export interface HandBackResult {
  runAt: Date;
  state: Record<string, unknown>;
}

interface PerformJobResults {
  result: TaskRunResult;
  timedOut: boolean;
}

type ReportTaskParamsType = Record<string, any>;

export interface MaxAttempts {
  maxTaskAttempts: number; // number of times the task will be retried
  maxRetries: number; // number of times the report generation logic within a single task run will be retried
}
export abstract class RunReportTask<
  TaskParams extends ReportTaskParamsType,
> implements ReportingTask {
  protected readonly logger: Logger;
  protected readonly queueTimeout: number;

  protected taskManagerStart?: TaskManagerStartContract;
  protected kibanaId?: string;
  protected kibanaName?: string;
  protected exportTypesRegistry: ExportTypesRegistry;
  protected eventTracker?: EventTracker;
  protected emailNotificationService?: EmailNotificationService;

  constructor(protected readonly opts: ConstructorOpts) {
    this.logger = opts.logger.get('runTask');
    this.exportTypesRegistry = opts.reporting.getExportTypesRegistry();
    this.queueTimeout = this.getQueueTimeout().asMilliseconds();
  }

  // Abstract methods
  public abstract exportType: string;
  protected abstract readonly scheduleType: ScheduleType;
  public abstract get TYPE(): string;

  public abstract getTaskDefinition(): TaskRegisterDefinition;

  public abstract scheduleTask(
    request: KibanaRequest,
    params: TaskParams
  ): Promise<ConcreteTaskInstance>;

  /**
   * Marks an existing report as processing. `newAttempt` is false when the last run was only
   * queuing for page-render-service.
   */
  protected async claimJob(
    task: Pick<ReportTaskParams, 'id' | 'index'>,
    newAttempt = true
  ): Promise<SavedReport> {
    const store = await this.opts.reporting.getStore();
    const report = await store.findReportFromTask(task); // receives seq_no and primary_term

    // A report is only saved as failed once it will not be attempted again. The task can still
    // run again if Kibana stopped before the task was removed, and must not repeat the export.
    if (
      report.status === JOB_STATUS.COMPLETED ||
      report.status === JOB_STATUS.WARNINGS ||
      report.status === JOB_STATUS.FAILED
    ) {
      throw new ReportAlreadyFinishedError(
        `Can not claim the report job: it is already ${report.status}!`
      );
    }

    if (newAttempt) {
      const hasNoAttemptsLeft = report.attempts >= this.getMaxRenderAttempts();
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
        throw new NoAttemptsLeftError(`Can not claim the report job: it has no attempts left!`);
      }
    }

    const m = moment();
    const startTime = m.toISOString();
    const expirationTime = m.add(this.queueTimeout).toISOString();

    const doc: ReportProcessingFields = {
      kibana_id: this.kibanaId,
      kibana_name: this.kibanaName,
      attempts: newAttempt ? report.attempts + 1 : report.attempts,
      max_attempts: this.getMaxRenderAttempts(),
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
      eventTracker?.claimJob({
        timeSinceCreation,
        scheduleType: this.scheduleType,
        ...(report.scheduled_report_id ? { scheduledTaskId: report.scheduled_report_id } : {}),
      });
    }

    const resp = await store.setReportClaimed(claimedReport, doc);
    claimedReport._seq_no = resp._seq_no!;
    claimedReport._primary_term = resp._primary_term!;

    return claimedReport;
  }

  protected abstract prepareJob(taskInstance: ConcreteTaskInstance): Promise<PrepareJobResults>;

  protected abstract getMaxAttempts(): MaxAttempts;

  /** Attempts a report may make, which render failures count against. */
  protected getMaxRenderAttempts(): number {
    return this.getMaxAttempts().maxTaskAttempts;
  }

  /** The result of a run that hands back or reschedules; recurring tasks add their report to it. */
  protected getHandBackResult(
    { runAt, state }: HandBackResult,
    _report: SavedReport,
    _taskInstance: ConcreteTaskInstance
  ): HandBackResult {
    return { runAt, state };
  }

  /** Whether a report cut short by Kibana shutting down resumes instead of failing. */
  protected async resumesAfterShutdown(_jobType: string): Promise<boolean> {
    return false;
  }

  /** Another run to save a final failure that could not be saved; undefined to give up on it. */
  protected getUnsavedFailureResult(
    _error: Error,
    _report: SavedReport,
    _taskInstance: ConcreteTaskInstance
  ): HandBackResult | undefined {
    return undefined;
  }

  /** Whether an earlier run moved the task's `runAt` away from the occurrence it is running. */
  protected isRescheduledOccurrence(_taskInstance: ConcreteTaskInstance): boolean {
    return false;
  }

  /** The result of a run that is done with its report, whether it completed or finally failed. */
  protected async getFinishedRunResult(
    _taskInstance: ConcreteTaskInstance
  ): Promise<{ runAt?: Date; state: Record<string, unknown> } | undefined> {
    return undefined;
  }

  /** Lets `render_retry.ts` reschedule or fail this task. */
  protected readonly reschedulesRenderRetries: boolean = false;

  protected abstract notify(
    report: SavedReport,
    taskInstance: ConcreteTaskInstance,
    output: TaskRunResult,
    byteSize: number,
    scheduledReport?: SavedObject<ScheduledReportType>,
    spaceId?: string
  ): Promise<void>;

  // Public methods
  public async init(
    taskManager: TaskManagerStartContract,
    emailNotificationService?: EmailNotificationService
  ) {
    this.taskManagerStart = taskManager;

    const { uuid, name } = this.opts.reporting.getServerInfo();
    this.kibanaId = uuid;
    this.kibanaName = name;

    this.emailNotificationService = emailNotificationService;
  }

  public getStatus() {
    if (this.taskManagerStart) {
      return ReportingTaskStatus.INITIALIZED;
    }

    return ReportingTaskStatus.UNINITIALIZED;
  }

  // Protected methods
  protected getTaskManagerStart() {
    if (!this.taskManagerStart) {
      throw new Error('Reporting task runner has not been initialized!');
    }
    return this.taskManagerStart;
  }

  protected getEventTracker(report: Report) {
    if (this.eventTracker) {
      return this.eventTracker;
    }

    const eventTracker = this.opts.reporting.getEventTracker(
      report._id,
      report.jobtype,
      report.payload.objectType
    );
    this.eventTracker = eventTracker;
    return this.eventTracker;
  }

  private async throwIfExportTypeUnavailable(jobType: string) {
    const exportType = this.exportTypesRegistry
      .getAll()
      .find((registered) => registered.jobType === jobType);
    if (!exportType) {
      throw new ExportTypeUnavailableError(
        `No export type from ${jobType} found to execute report`
      );
    }
    if (!(await this.opts.reporting.isExportTypeEnabled(exportType.id, this.scheduleType))) {
      throw new ExportTypeUnavailableError(`Export type ${exportType.id} is disabled`);
    }
  }

  protected getJobContentEncoding(jobType: string) {
    const exportType = this.exportTypesRegistry.getByJobType(jobType);
    return exportType.jobContentEncoding;
  }

  protected getJobContentExtension(jobType: string) {
    const exportType = this.exportTypesRegistry.getByJobType(jobType);
    return exportType.jobContentExtension;
  }

  protected getMaxConcurrency() {
    return this.opts.config.queue.pollEnabled ? 1 : 0;
  }

  protected getQueueTimeout() {
    const maxAttempts = this.getMaxAttempts();
    const configuredTimeoutDuration: moment.Duration = numberToDuration(
      this.opts.config.queue.timeout
    );
    // round up from ms to the nearest second
    return moment.duration({
      milliseconds: configuredTimeoutDuration.asMilliseconds() * (maxAttempts.maxRetries + 1),
    });
  }

  protected getQueueTimeoutAsInterval() {
    // round up from ms to the nearest second
    return Math.ceil(this.getQueueTimeout().asSeconds()) + 's';
  }

  /**
   * True for a PNG or PDF report rendered by this Kibana's own browser. If Kibana stops while
   * generating one, the report likely caused it, so it is failed instead of generated again. A
   * single report is first given one retry.
   */
  protected async isAbandonedWhenInterrupted(jobType: string): Promise<boolean> {
    if (!BROWSER_RENDERED_JOB_TYPES.includes(jobType)) {
      return false;
    }
    const { pageRenderScreenshotting } = await this.opts.reporting.getPluginStartDeps();
    return !pageRenderScreenshotting;
  }

  /** True for a PNG or PDF report that is rendered by the page-render-service. */
  protected async isRenderedByService(jobType: string): Promise<boolean> {
    if (!BROWSER_RENDERED_JOB_TYPES.includes(jobType)) {
      return false;
    }
    const { pageRenderScreenshotting } = await this.opts.reporting.getPluginStartDeps();
    return Boolean(pageRenderScreenshotting);
  }

  /**
   * Re-fetches the report doc's current `_seq_no`/`_primary_term` and updates `report` in place.
   * A prior attempt can advance the doc's `seq_no` (e.g. via `ContentStream#writeHead`) before
   * failing; without this refresh the next write reuses the stale value and Elasticsearch rejects
   * it with a `version_conflict_engine_exception` (#255230, #234877).
   */
  private async refreshReportSeqNo(report: SavedReport): Promise<void> {
    try {
      const { asInternalUser: client } = await this.opts.reporting.getEsClient();
      const document = await client.get<ReportSource>({
        index: report._index,
        id: report._id,
      });
      if (document._seq_no == null || document._primary_term == null) {
        throw new Error(`Report doc ${report._id} is missing _seq_no/_primary_term!`);
      }
      report._seq_no = document._seq_no;
      report._primary_term = document._primary_term;
    } catch (err) {
      // Non-fatal: fall back to the in-memory values (the subsequent write may still conflict).
      errorLogger(this.logger, `Error refreshing report doc state for ${report._id}`, err, [
        report._id,
      ]);
    }
  }

  protected async saveExecutionError(
    report: SavedReport,
    failedToExecuteErr: Error,
    isLastAttempt: boolean
  ): Promise<UpdateResponse<ReportDocument>> {
    const message = `Saving execution error for ${report.jobtype} job ${report._id}`;
    const errorParsed = parseError(failedToExecuteErr);
    // log the error
    errorLogger(this.logger, message, failedToExecuteErr, [report._id]);

    // update the report in the store
    const store = await this.opts.reporting.getStore();
    const doc: ReportFailedFields = {
      output: null,
      error: errorParsed,
    };

    if (isLastAttempt) {
      const error = mapToReportingError(failedToExecuteErr);
      const docOutput = this.formatOutput(error);
      const completedTime = moment();
      doc.completed_at = completedTime.toISOString();
      doc.output = docOutput ?? null;

      const response = await store.setReportFailed(report, doc);

      // event tracking of failed job, once it is saved: saving it can take more than one run
      const eventTracker = this.getEventTracker(report);
      const timeSinceCreation = Date.now() - new Date(report.created_at).valueOf();
      reportingTelemetry.recordDelivery(timeSinceCreation / 1000, {
        jobType: report.jobtype,
        outcome: 'failed',
        errorCode: docOutput?.error_code ?? 'unknown',
      });
      eventTracker?.failJob({
        timeSinceCreation,
        errorCode: docOutput?.error_code ?? 'unknown',
        errorMessage: error?.message ?? 'unknown',
        scheduleType: report.scheduled_report_id ? ScheduleType.SCHEDULED : ScheduleType.SINGLE,
        ...(report.scheduled_report_id ? { scheduledTaskId: report.scheduled_report_id } : {}),
      });

      return response;
    }

    return await store.setReportError(report, doc);
  }

  protected async saveExecutionWarning(
    report: SavedReport,
    output: CompletedReportOutput,
    message: string
  ): Promise<UpdateResponse<ReportDocument>> {
    this.logger.warn(message, { tags: [report._id] });

    // update the report in the store
    const store = await this.opts.reporting.getStore();
    const doc: ReportWarningFields = {
      output,
      warning: message,
    };

    return await store.setReportWarning(report, doc);
  }

  protected formatOutput(output: CompletedReportOutput | ReportingError): ReportOutput {
    const docOutput = {} as ReportOutput;
    const unknownMime = null;

    if (isOutput(output)) {
      docOutput.content_type = output.content_type || unknownMime;
      docOutput.max_size_reached = output.max_size_reached;
      docOutput.csv_contains_formulas = output.csv_contains_formulas;
      docOutput.size = output.size;
      docOutput.warnings =
        output.warnings && output.warnings.length > 0 ? output.warnings : undefined;
      docOutput.error_code = output.error_code;
    } else {
      const defaultOutput = null;
      docOutput.content = output.humanFriendlyMessage?.() || output.toString() || defaultOutput;
      docOutput.content_type = unknownMime;
      docOutput.warnings = [output.toString()];
      docOutput.error_code = output.code;
      docOutput.size = typeof docOutput.content === 'string' ? docOutput.content.length : 0;
    }

    return docOutput;
  }

  protected async getRequestToUse({
    requestFromTask,
    spaceId,
    encryptedHeaders,
  }: GetHeadersOpts): Promise<KibanaRequest> {
    let useApiKeyAuthentication: boolean = false;

    let apiKeyAuthHeaders;
    if (requestFromTask) {
      apiKeyAuthHeaders = requestFromTask.headers;
      useApiKeyAuthentication = true;
      this.logger.debug(`Using API key authentication with request from task instance`);
    }

    let decryptedHeaders;
    if (this.opts.config.encryptionKey && encryptedHeaders) {
      // get decrypted headers
      decryptedHeaders = await decryptJobHeaders(
        this.opts.config.encryptionKey,
        encryptedHeaders,
        this.logger
      );
    }

    if (!decryptedHeaders && !apiKeyAuthHeaders) {
      throw new MissingAuthenticationError();
    }

    let headersToUse: Headers = {};

    if (useApiKeyAuthentication && apiKeyAuthHeaders) {
      this.logger.debug(`Merging API key authentication headers with decrypted headers`);
      const { cookie, authorization, ...restDecryptedHeaders } = decryptedHeaders || {};

      headersToUse = {
        ...apiKeyAuthHeaders,
        ...restDecryptedHeaders,
      };
    } else {
      this.logger.debug(`Using decrypted headers only`);
      headersToUse = decryptedHeaders || {};
    }

    const requestToUse = this.getFakeRequest(headersToUse, spaceId, this.logger);

    // The external-credential verdict Task Manager marked on `requestFromTask` is bound to that
    // request object, so rebuilding the request drops it. Re-mark the rebuilt request: its
    // `authorization` header is the task request's one (decrypted `authorization` is excluded from
    // the merge above), and UIAM rejects user-created (external) Cloud API keys presented with the
    // UIAM shared secret.
    if (requestFromTask && isExternalUiamCredential(requestFromTask)) {
      markExternalUiamCredential(requestToUse);
    }

    return requestToUse;
  }

  protected getFakeRequest(
    headers: Headers,
    spaceId: string | undefined,
    logger = this.logger
  ): KibanaRequest {
    if (spaceId && spaceId !== DEFAULT_SPACE_ID) {
      logger.info(`Generating request for space: ${spaceId}`);
    }
    const rawRequest: FakeRawRequest = {
      headers,
      spaceId: spaceId ? brandSpaceId(spaceId) : undefined,
    };
    return kibanaRequestFactory(rawRequest);
  }

  protected async performJob({
    task,
    fakeRequest,
    taskInstanceFields,
    cancellationToken,
    stream,
  }: PerformJobOpts): Promise<PerformJobResults> {
    const exportType = this.exportTypesRegistry.getByJobType(task.jobtype);
    // notify usage
    exportType.notifyUsage(this.exportType);

    // run the report
    // if workerFn doesn't finish before timeout, call the cancellationToken and throw an error
    const request = await this.getRequestToUse({
      requestFromTask: fakeRequest,
      spaceId: task.payload.spaceId,
      encryptedHeaders: task.payload.headers,
    });

    // We use this internal timeout mechanism (vs relying solely on the task manager cancel function)
    // to handle scheduled exports that have been configured to retry multiple times within a single task run
    // because task manager does not retry recurring tasks.
    let jobTimedOut: boolean = false;
    const timerId = setTimeout(() => {
      jobTimedOut = true;
      try {
        cancellationToken.cancel();
      } catch (err) {
        errorLogger(this.logger, 'Error cancelling timed-out report', err);
      }
    }, this.queueTimeout);

    const runTaskPromise = exportType.runTask({
      jobId: task.id,
      payload: task.payload,
      request,
      taskInstanceFields,
      cancellationToken,
      stream,
      useInternalUser: task.useInternalUser,
    });

    // Hard timeout fallback: the cooperative timer above only cancels the token, so a runTask that
    // ignores it would hang this run forever. Force-fail a grace period after the cancel.
    try {
      const outcome = await withTimeout({
        promise: runTaskPromise,
        timeoutMs: this.queueTimeout + FORCE_TIMEOUT_GRACE_PERIOD,
      });
      if (outcome.timedout) {
        errorLogger(
          this.logger,
          `Report ${task.id} did not honor the cancellation token within the grace period; force-failing the run.`
        );
        throw new QueueTimeoutError();
      }
      return { result: outcome.value, timedOut: jobTimedOut };
    } catch (err) {
      // Surface the timeout even when runTask rejects on cancel instead of resolving with partial data like CSV does.
      if (jobTimedOut) {
        throw new QueueTimeoutError();
      }
      throw err;
    } finally {
      clearTimeout(timerId);
      // If the force timeout won the race, runTask may still reject later; catch to prevent unhandled rejection.
      runTaskPromise.catch(() => {});
    }
  }

  protected async completeJob(
    report: SavedReport,
    attempts: number,
    output: CompletedReportOutput
  ): Promise<SavedReport> {
    let docId = `/${report._index}/_doc/${report._id}`;

    this.logger.debug(`Saving ${report.jobtype} to ${docId}.`, { tags: [report._id] });

    const completedTime = moment();
    const docOutput = this.formatOutput(output);
    const store = await this.opts.reporting.getStore();
    const doc = {
      completed_at: completedTime.toISOString(),
      metrics: output.metrics,
      output: docOutput,
    };
    docId = `/${report._index}/_doc/${report._id}`;

    const resp = await store.setReportCompleted(report, doc);

    this.logger.info(`Saved ${report.jobtype} job ${docId}`, { tags: [report._id] });
    report._seq_no = resp._seq_no!;
    report._primary_term = resp._primary_term!;

    // event tracking of completed job
    const eventTracker = this.getEventTracker(report);
    const byteSize = docOutput.size;
    const timeSinceCreation = completedTime.valueOf() - new Date(report.created_at).valueOf();
    reportingTelemetry.recordDelivery(timeSinceCreation / 1000, {
      jobType: report.jobtype,
      outcome: 'completed',
    });

    const scheduleType = report.scheduled_report_id ? ScheduleType.SCHEDULED : ScheduleType.SINGLE;
    if (output.metrics?.csv != null) {
      eventTracker?.completeJobCsv({
        byteSize,
        timeSinceCreation,
        csvRows: output.metrics.csv.rows ?? -1,
        scheduleType,
        attempt: attempts,
        ...(report.scheduled_report_id ? { scheduledTaskId: report.scheduled_report_id } : {}),
      });
    } else if (output.metrics?.pdf != null || output.metrics?.png != null) {
      const { width, height } = report.payload.layout?.dimensions ?? {};
      eventTracker?.completeJobScreenshot({
        byteSize,
        timeSinceCreation,
        scheduleType,
        attempt: attempts,
        screenshotLayout: report.payload.layout?.id ?? 'preserve_layout',
        numPages: output.metrics.pdf?.pages ?? -1,
        screenshotPixels: Math.round((width ?? 0) * (height ?? 0)),
        ...(report.scheduled_report_id ? { scheduledTaskId: report.scheduled_report_id } : {}),
      });
    }

    return report;
  }

  // Generic is used to let TS infer the return type at call site.
  protected async throwIfKibanaShutsDown<T>(): Promise<T> {
    await Rx.firstValueFrom(this.opts.reporting.getKibanaShutdown$());
    throw new KibanaShuttingDownError();
  }

  /*
   * Provides a TaskRunner for Task Manager
   */
  protected getTaskRunner(): TaskRunCreatorFunction {
    // Keep a separate local stack for each task run
    return ({ taskInstance, fakeRequest }: RunContext) => {
      let jobId: string;
      let output: PerformJobResults | undefined;
      let cancellationToken: CancellationToken | undefined;
      const { retryAt: taskRetryAt, startedAt: taskStartedAt } = taskInstance;

      return {
        /*
         * Runs a reporting job
         * Claim job: Finds the report in ReportingStore, updates it to "processing"
         * Perform job: Gets the export type's runner, runs it with the job params
         * Complete job: Updates the report in ReportStore with the output from the runner
         * If any error happens, additional retry attempts may be picked up by a separate instance
         */
        run: async () => {
          if (this.kibanaId == null) {
            throw new Error(`Kibana instance ID is undefined!`);
          }
          if (this.kibanaName == null) {
            throw new Error(`Kibana instance name is undefined!`);
          }
          const { attempts: taskAttempts } = taskInstance;
          let report: SavedReport | undefined;
          const {
            jobId: jId,
            report: preparedReport,
            task,
            scheduledReport,
            isInterrupted,
            isAlreadyFinished,
            finalError,
            claimRetry,
          } = await this.prepareJob(taskInstance);
          jobId = jId;
          report = preparedReport;
          // After prepareJob, which may have dropped the state of an occurrence it did not resume.
          const { waitingSince, firstRunAt = Date.now() } = (taskInstance.state ??
            {}) as RenderRetryState;

          if (!report || !task) {
            this.opts.reporting.untrackReport(jobId);
            const failedToClaimError = new Error(`Job ${jobId} could not be claimed. Exiting...`);
            if (claimRetry) {
              return {
                ...claimRetry,
                taskRunError: createTaskRunError(failedToClaimError, TaskErrorSource.FRAMEWORK),
              };
            }
            if (isAlreadyFinished) {
              // An unrecoverable error deletes a recurring task, so its schedule survives instead.
              if (taskInstance.schedule) {
                return {
                  ...(await this.getFinishedRunResult(taskInstance))!,
                  ...(finalError
                    ? { taskRunError: createTaskRunError(finalError, TaskErrorSource.FRAMEWORK) }
                    : {}),
                };
              }
              // Another run could only be rejected the same way, so the task ends here.
              throwUnrecoverableError(failedToClaimError);
            }
            // Throw so Task manager can clean up the failed task
            throw failedToClaimError;
          }

          const { jobtype: jobType, attempts } = report;
          // Finds every run of a report in APM; page-render-service records the same ID.
          apm.currentTransaction?.addLabels({ report_id: jobId });

          const maxAttempts = this.getMaxAttempts();
          if (maxAttempts) {
            this.logger.debug(
              `Starting ${jobType} report ${jobId}: attempt ${attempts} of ${this.getMaxRenderAttempts()}.`,
              { tags: [jobId] }
            );
          } else {
            this.logger.debug(`Starting ${jobType} report ${jobId}.`, { tags: [jobId] });
          }

          this.logger.debug(`Reports running: ${this.opts.reporting.countConcurrentReports()}.`, {
            tags: [jobId],
          });

          const eventLog = this.opts.reporting.getEventLogger(
            new Report({ ...task, _id: task.id, _index: task.index })
          );

          try {
            if (isInterrupted) {
              // Nothing can record a failure while Kibana is stopping unexpectedly, so the next
              // run records it, the same way as any other failure that is not retried.
              throw new KibanaStoppedUnexpectedlyError(
                'The previous attempt ended without recording an outcome.'
              );
            }

            await this.throwIfExportTypeUnavailable(jobType);

            const retries = maxAttempts.maxRetries;
            let atmpts: number | undefined = retries > 0 ? 0 : undefined;
            await retryOnError({
              logger: this.logger,
              retries,
              report,
              // Render errors go through the retry ladder between runs instead.
              skipRetry: (err) =>
                this.reschedulesRenderRetries && err instanceof RenderServiceError,
              operation: async (rep: SavedReport) => {
                cancellationToken = new CancellationToken();
                // Reset per attempt so a later attempt that rejects before performJob returns
                // can't read a prior attempt's result when classifying the failure.
                output = undefined;
                // keep track of the number of times we try within the task
                atmpts = isNumber(atmpts) ? atmpts + 1 : undefined;

                // Retries only: a prior attempt may have advanced the doc's seq_no before failing.
                if (isNumber(atmpts) && atmpts > 1) {
                  await this.refreshReportSeqNo(rep);
                }

                const jobContentEncoding = this.getJobContentEncoding(jobType);
                const stream = await getContentStream(
                  this.opts.reporting,
                  {
                    id: rep._id,
                    index: rep._index,
                    if_primary_term: rep._primary_term,
                    if_seq_no: rep._seq_no,
                  },
                  {
                    encoding: jobContentEncoding === 'base64' ? 'base64' : 'raw',
                  }
                );
                eventLog.logExecutionStart();

                // Listen for stream errors so they and reject to prevent unhandled rejections
                let streamErrorReject: (err: Error) => void;
                const rejectIfStreamError = new Promise<never>((_, reject) => {
                  streamErrorReject = reject;
                  stream.once('error', reject);
                });

                const performJobPromise = this.performJob({
                  task,
                  fakeRequest,
                  taskInstanceFields: {
                    retryAt: taskRetryAt,
                    startedAt: taskStartedAt,
                    ...(task.created_at
                      ? {
                          report: {
                            id: task.id,
                            createdAt: new Date(task.created_at),
                            firstRunAt: new Date(firstRunAt),
                            ...(waitingSince === undefined
                              ? {}
                              : { waitingSince: new Date(waitingSince) }),
                          },
                        }
                      : {}),
                    canHandBack: this.reschedulesRenderRetries,
                  },
                  cancellationToken,
                  stream,
                });

                try {
                  output = await Promise.race<PerformJobResults>([
                    performJobPromise,
                    this.throwIfKibanaShutsDown(),
                    rejectIfStreamError,
                  ]);

                  if (output.timedOut) {
                    throw new QueueTimeoutError();
                  }
                } catch (raceErr) {
                  stream.removeListener('error', streamErrorReject!);
                  // performJob may still reject after losing the race; swallow it to avoid an
                  // unhandled rejection.
                  performJobPromise.catch(() => {});
                  // Swallow errors from the abandoned stream so an unhandled 'error' can't crash
                  // the process. `on`, not `once`, in case it errors more than once.
                  stream.on('error', () => {});
                  // Stop the abandoned stream so it can't keep writing to the report doc
                  // concurrently with the next attempt.
                  stream.destroy();
                  throw raceErr;
                }

                // Removing so errors in _final are handled only by finishedWithNoPendingCallbacks
                // and don't cause unhandled rejections
                stream.removeListener('error', streamErrorReject!);

                stream.end();

                this.logger.debug(`Begin waiting for the stream's pending callbacks...`, {
                  tags: [jobId],
                });
                await finishedWithNoPendingCallbacks(stream);
                this.logger.info(`The stream's pending callbacks have completed.`, {
                  tags: [jobId],
                });

                rep._seq_no = stream.getSeqNo()!;
                rep._primary_term = stream.getPrimaryTerm()!;

                const byteSize = stream.bytesWritten;
                eventLog.logExecutionComplete({ ...(output.result.metrics ?? {}), byteSize });

                if (output.result) {
                  this.logger.debug(`Job output size: ${byteSize} bytes.`, { tags: [jobId] });
                  // Update the job status to "completed"
                  report = await this.completeJob(rep, isNumber(atmpts) ? atmpts : rep.attempts, {
                    ...output.result,
                    size: byteSize,
                  });

                  await this.notify(
                    report,
                    taskInstance,
                    output.result,
                    byteSize,
                    scheduledReport,
                    task.payload.spaceId
                  );
                }

                this.logger.debug(`Stopping ${jobId}.`, { tags: [jobId] });
              },
            });
            return await this.getFinishedRunResult(taskInstance);
          } catch (failedToExecuteErr) {
            const renderRetryState: RenderRetryState = { ...taskInstance.state, firstRunAt };
            const renderRetry = this.reschedulesRenderRetries
              ? decideRenderRetry(failedToExecuteErr, renderRetryState, {
                  attempts,
                  maxAttempts: this.getMaxRenderAttempts(),
                  claimedRunAt: taskInstance.runAt,
                })
              : undefined;
            if (renderRetry) {
              reportingTelemetry.recordRenderRetry(renderRetry.reason, renderRetry.action);
            }

            if (renderRetry?.action === RenderRetryAction.HAND_BACK) {
              // Not a failure: the report stays processing, and the next run waits again.
              eventLog.logRetry();
              cancellationToken?.cancel();
              this.logger.info(
                `Job ${jobId} is waiting for render capacity and will run again: ${failedToExecuteErr.message}`,
                { tags: [jobId] }
              );
              return this.getHandBackResult(renderRetry, report!, taskInstance);
            }

            if (
              failedToExecuteErr instanceof KibanaShuttingDownError &&
              (await this.resumesAfterShutdown(jobType))
            ) {
              eventLog.logRetry();
              cancellationToken?.cancel();
              this.logger.info(
                `Job ${jobId} was cut short by Kibana shutting down and will run again.`,
                { tags: [jobId] }
              );
              return this.getHandBackResult(
                { runAt: taskInstance.runAt, state: { ...renderRetryState, queued: true } },
                report!,
                taskInstance
              );
            }

            const isExportTypeUnavailable =
              failedToExecuteErr instanceof ExportTypeUnavailableError;
            const attemptCount = attemptsMade(renderRetryState, taskAttempts ?? 0, attempts);
            // The browser, the PDF worker or Kibana died, which the same report would likely cause
            // again.
            const isNonRetryable = isNonRetryableError(failedToExecuteErr);
            const isLastAttempt =
              isExportTypeUnavailable ||
              isNonRetryable ||
              (renderRetry
                ? renderRetry.action === RenderRetryAction.FAIL
                : attemptCount
                  ? attemptCount >= maxAttempts.maxTaskAttempts
                  : true);
            eventLog.logError(failedToExecuteErr);

            // A prior attempt may have advanced the doc's seq_no before failing; refresh so the
            // failure-status write doesn't hit a version conflict. This run has not written to an
            // interrupted report, so a conflict there means the earlier attempt was still running
            // and has saved its own outcome, which must not be overwritten.
            if (report && !isInterrupted) {
              await this.refreshReportSeqNo(report);
            }

            let isFailureSaved = true;
            await this.saveExecutionError(report, failedToExecuteErr, isLastAttempt).catch(
              (failedToSaveError) => {
                isFailureSaved = false;
                errorLogger(
                  this.logger,
                  `Error in saving execution error ${jobId}`,
                  failedToSaveError,
                  [jobId]
                );
              }
            );

            if (cancellationToken) {
              cancellationToken.cancel();
            }

            if (isNonRetryable) {
              this.logger.info(
                `Job ${jobId} failed and will not be retried, as it would likely fail again. Error: ${failedToExecuteErr.message}.`,
                { tags: [jobId] }
              );
            } else if (isLastAttempt) {
              this.logger.info(
                `Job ${jobId} failed on its last attempt and will not be retried. Error: ${failedToExecuteErr.message}.`,
                { tags: [jobId] }
              );
            } else {
              this.logger.info(
                `Job ${jobId} failed, but will be retried. Error: ${failedToExecuteErr.message}.`,
                { tags: [jobId] }
              );
            }

            const isUserError =
              isExportTypeUnavailable ||
              (failedToExecuteErr instanceof QueueTimeoutError &&
                output?.result.user_error === true);
            const isSpent =
              renderRetry?.action === RenderRetryAction.FAIL ||
              (isLastAttempt && attemptCount > (taskAttempts ?? 0));

            // An unrecoverable error deletes a recurring task, and any other error makes Task Manager
            // count the next occurrence from this run instead of from the occurrence.
            if (
              taskInstance.schedule &&
              (isSpent ||
                (isLastAttempt &&
                  // Another run of the interrupted report may have saved its own outcome.
                  ((!isFailureSaved && !isInterrupted) ||
                    this.isRescheduledOccurrence(taskInstance))))
            ) {
              const unsavedFailureResult = isFailureSaved
                ? undefined
                : this.getUnsavedFailureResult(failedToExecuteErr, report!, taskInstance);
              // Reported as a failed run, so that Task Manager's metrics and event log show it.
              return {
                ...(unsavedFailureResult ?? (await this.getFinishedRunResult(taskInstance))!),
                taskRunError: createTaskRunError(
                  failedToExecuteErr,
                  isUserError ? TaskErrorSource.USER : TaskErrorSource.FRAMEWORK
                ),
              };
            }

            if (isExportTypeUnavailable) {
              const userError = createTaskRunError(failedToExecuteErr, TaskErrorSource.USER);
              // Unrecoverable errors delete recurring tasks, so scheduled reports keep their schedule.
              if (this.scheduleType === ScheduleType.SINGLE) {
                throwUnrecoverableError(userError);
              }
              throw userError;
            }

            if (renderRetry?.action === RenderRetryAction.RESCHEDULE) {
              return this.getHandBackResult(renderRetry, report!, taskInstance);
            }
            if (isSpent) {
              // A reschedule may have restarted Task Manager's count: don't rerun a spent report.
              throwUnrecoverableError(failedToExecuteErr);
            }
            let error = failedToExecuteErr;
            if (isUserError) {
              error = createTaskRunError(failedToExecuteErr, TaskErrorSource.USER);
            }

            // Task Manager is allowed one attempt more than a report, so a failed last attempt has
            // to end the task as well. An unrecoverable error deletes a recurring task, so a
            // scheduled report waits for its next run instead. If the failure was not saved, retry
            // rather than leave the report processing with no task.
            if (isLastAttempt && isFailureSaved && !taskInstance.schedule) {
              throwUnrecoverableError(error);
            }

            throwRetryableError(error, new Date(Date.now() + TIME_BETWEEN_ATTEMPTS));
          } finally {
            // untrack the report for concurrency awareness
            this.opts.reporting.untrackReport(jobId);
            this.logger.debug(`Reports running: ${this.opts.reporting.countConcurrentReports()}.`, {
              tags: [jobId],
            });
          }
        },

        /*
         * Called by Task Manager to stop the report execution process in case
         * of timeout or server shutdown
         */
        cancel: async () => {
          if (jobId) {
            this.logger.warn(`Cancelling job ${jobId}...`, { tags: [jobId] });
          }
          if (cancellationToken) {
            cancellationToken.cancel();
          }
        },
      };
    };
  }
}
