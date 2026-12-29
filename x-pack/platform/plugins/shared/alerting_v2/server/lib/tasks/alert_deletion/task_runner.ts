/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import type { ElasticsearchClient } from '@kbn/core/server';
import { isRetryableEsClientError } from '@kbn/core-elasticsearch-server-utils';
import { ALERT_ACTIONS_DATA_STREAM, ALERT_EVENTS_DATA_STREAM } from '@kbn/alerting-v2-constants';
import { PluginStart } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import type { SecurityServiceStart } from '@kbn/core-security-server';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { throwUnrecoverableError } from '@kbn/task-manager-plugin/server';
import type { RunContext, RunResult } from '@kbn/task-manager-plugin/server/task';
import { inject, injectable } from 'inversify';
import { ALERTING_LOG_CODES } from '../../errors/error_codes';
import { EsServiceInternalToken } from '../../services/es_service/tokens';
import {
  LoggerServiceToken,
  type LoggerServiceContract,
} from '../../services/logger_service/logger_service';
import type { AlertingTaskRunner } from '../../services/task_run_scope_service/create_task_runner';
import {
  ALERT_DELETION_AUDIT_ACTION,
  ALERT_DELETION_TASK_TYPE,
  BUSY_SPACE_RETRY_MS,
  getAlertDeletionSpaceScope,
  MAX_CLEANUP_DURATION_MS,
  POLL_INTERVAL_MS,
  RUN_BUDGET_MS,
  TRANSIENT_ERROR_RETRY_MS,
} from './constants';
import {
  cancelDeleteByQueryTask,
  getDeleteByQueryTaskStatus,
  startDeleteByQuery,
} from './delete_by_query_task';
import { selectAlertsPage } from './select_alerts';
import type { AlertDeletionTaskParams } from './task_definition';
import type { AlertDeletionCleanup, AlertDeletionPage, LatestTaskStateSchema } from './task_state';

type TaskRunParams = Pick<RunContext, 'taskInstance' | 'signal' | 'setCustomTaskRunEventFields'>;

type CleanupStatus = 'in_progress' | 'completed' | 'failed';

interface StepResult {
  cleanup: AlertDeletionCleanup;
  done: boolean;
  waiting: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;

const delay = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });

const isTransientEsError = (error: unknown): boolean =>
  error instanceof errors.ElasticsearchClientError && isRetryableEsClientError(error);

const toCutoff = (days: number | undefined, now: number): string | null =>
  days === undefined ? null : new Date(now - days * DAY_MS).toISOString();

const buildPageQuery = (
  spaceId: string,
  { phase, alertIds }: AlertDeletionPage
): estypes.QueryDslQueryContainer => ({
  bool: {
    filter: [
      { term: { space_id: spaceId } },
      { terms: { [phase === 'alert_actions' ? 'alert_id' : 'alert.id']: alertIds } },
    ],
  },
});

@injectable()
export class AlertDeletionTaskRunner implements AlertingTaskRunner {
  constructor(
    @inject(EsServiceInternalToken) private readonly esClient: ElasticsearchClient,
    @inject(PluginStart<TaskManagerStartContract>('taskManager'))
    private readonly taskManager: TaskManagerStartContract,
    @inject(CoreStart('security')) private readonly security: SecurityServiceStart,
    @inject(LoggerServiceToken) private readonly loggerService: LoggerServiceContract
  ) {}

  public async run({
    taskInstance,
    signal,
    setCustomTaskRunEventFields,
  }: TaskRunParams): Promise<RunResult> {
    const params = taskInstance.params as AlertDeletionTaskParams;
    const { spaceId } = params;
    const logger = this.loggerService
      .forSubsystem('tasks')
      .withLabels({ space_id: spaceId, task_id: taskInstance.id });
    const state = taskInstance.state as LatestTaskStateSchema;

    let cleanup = state.cleanup;
    if (cleanup === null) {
      let busy: boolean;
      try {
        busy = await this.isSpaceBusy(spaceId, taskInstance.id);
      } catch (error) {
        if (!isTransientEsError(error)) {
          throw error;
        }
        logger.warn({
          message: 'Alert deletion hit a transient Elasticsearch error and will resume in a minute',
          error,
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_STEP_FAILED,
        });
        return {
          state: { cleanup: null },
          runAt: new Date(Date.now() + TRANSIENT_ERROR_RETRY_MS),
        };
      }
      if (busy) {
        return {
          state: { cleanup: null },
          runAt: new Date(Date.now() + BUSY_SPACE_RETRY_MS),
        };
      }
      cleanup = this.startCleanup(params);
    }

    const recordOutcome = (status: CleanupStatus, current: AlertDeletionCleanup) =>
      setCustomTaskRunEventFields({
        alert_deletion: {
          space_id: spaceId,
          mode: params.mode,
          status,
          alerts_deleted: current.alertsDeleted,
          started_at: current.startedAt,
        },
      });

    const runDeadline = Date.now() + RUN_BUDGET_MS;
    try {
      if (cleanup.cutoffs.active === null && cleanup.cutoffs.inactive === null) {
        throw new Error('Alert deletion requires an active or inactive threshold');
      }

      while (true) {
        if (Date.now() - Date.parse(cleanup.startedAt) > MAX_CLEANUP_DURATION_MS) {
          throw new Error(
            `Alert deletion did not finish within ${MAX_CLEANUP_DURATION_MS / DAY_MS} day`
          );
        }

        const step = await this.step(cleanup, spaceId, signal, logger);
        cleanup = step.cleanup;

        if (step.done) {
          recordOutcome('completed', cleanup);
          this.audit(spaceId, cleanup);
          return { state: { cleanup: null } };
        }

        if (signal.aborted || Date.now() >= runDeadline) {
          recordOutcome('in_progress', cleanup);
          return { state: { cleanup }, runAt: new Date() };
        }

        if (step.waiting) {
          await delay(POLL_INTERVAL_MS, signal);
        }
      }
    } catch (error) {
      if (signal.aborted) {
        recordOutcome('in_progress', cleanup);
        return { state: { cleanup }, runAt: new Date() };
      }

      // Every step is safe to repeat; the one-day limit bounds how long this keeps retrying.
      if (isTransientEsError(error)) {
        logger.warn({
          message: 'Alert deletion hit a transient Elasticsearch error and will resume in a minute',
          error,
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_STEP_FAILED,
        });
        recordOutcome('in_progress', cleanup);
        return {
          state: { cleanup },
          runAt: new Date(Date.now() + TRANSIENT_ERROR_RETRY_MS),
        };
      }

      const failure = error instanceof Error ? error : new Error(String(error));
      await this.stopEsTask(cleanup, logger);
      recordOutcome('failed', cleanup);
      this.audit(spaceId, cleanup, failure);
      logger.error({
        message: `Alert deletion failed after deleting ${cleanup.alertsDeleted} alerts`,
        error,
        code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_FAILED,
      });
      throwUnrecoverableError(failure);
    }
  }

  private startCleanup({
    activeThresholdDays,
    inactiveThresholdDays,
  }: AlertDeletionTaskParams): AlertDeletionCleanup {
    const now = Date.now();
    return {
      startedAt: new Date(now).toISOString(),
      cutoffs: {
        active: toCutoff(activeThresholdDays, now),
        inactive: toCutoff(inactiveThresholdDays, now),
      },
      cursor: null,
      page: null,
      alertsDeleted: 0,
    };
  }

  private async isSpaceBusy(spaceId: string, taskId: string): Promise<boolean> {
    const { docs } = await this.taskManager.fetch({
      query: {
        bool: {
          filter: [
            { term: { 'task.taskType': ALERT_DELETION_TASK_TYPE } },
            { term: { 'task.scope': getAlertDeletionSpaceScope(spaceId) } },
          ],
        },
      },
      size: 100,
    });
    return docs.some(
      ({ id, state }) => id !== taskId && Boolean((state as LatestTaskStateSchema).cleanup)
    );
  }

  private async step(
    cleanup: AlertDeletionCleanup,
    spaceId: string,
    signal: AbortSignal,
    logger: LoggerServiceContract
  ): Promise<StepResult> {
    const { page } = cleanup;

    if (page?.esTaskId) {
      const status = await getDeleteByQueryTaskStatus({
        esClient: this.esClient,
        taskId: page.esTaskId,
        signal,
      });
      if (status.state === 'running') {
        return { cleanup, done: false, waiting: true };
      }
      if (status.state === 'missing') {
        logger.warn({
          message: `Delete by query task ${page.esTaskId} no longer exists; deleting the page again`,
          code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_ES_TASK_NOT_FOUND,
        });
        return {
          cleanup: { ...cleanup, page: { ...page, esTaskId: null } },
          done: false,
          waiting: false,
        };
      }
      const next: AlertDeletionCleanup =
        page.phase === 'alert_actions'
          ? { ...cleanup, page: { ...page, phase: 'rule_events', esTaskId: null } }
          : { ...cleanup, page: null, alertsDeleted: cleanup.alertsDeleted + page.alertIds.length };
      return { cleanup: next, done: false, waiting: false };
    }

    if (page) {
      const esTaskId = await startDeleteByQuery({
        esClient: this.esClient,
        index:
          page.phase === 'alert_actions' ? ALERT_ACTIONS_DATA_STREAM : ALERT_EVENTS_DATA_STREAM,
        query: buildPageQuery(spaceId, page),
        signal,
      });
      return { cleanup: { ...cleanup, page: { ...page, esTaskId } }, done: false, waiting: true };
    }

    const { alertIds, nextCursor } = await selectAlertsPage({
      esClient: this.esClient,
      spaceId,
      cutoffs: cleanup.cutoffs,
      cursor: cleanup.cursor,
      signal,
    });
    if (nextCursor === null) {
      return { cleanup, done: true, waiting: false };
    }
    return {
      cleanup: {
        ...cleanup,
        cursor: nextCursor,
        page: alertIds.length > 0 ? { alertIds, phase: 'alert_actions', esTaskId: null } : null,
      },
      done: false,
      waiting: false,
    };
  }

  private async stopEsTask(
    { page }: AlertDeletionCleanup,
    logger: LoggerServiceContract
  ): Promise<void> {
    if (!page?.esTaskId) {
      return;
    }
    try {
      await cancelDeleteByQueryTask({ esClient: this.esClient, taskId: page.esTaskId });
    } catch (error) {
      logger.warn({
        message: `Failed to cancel delete by query task ${page.esTaskId}`,
        error,
        code: ALERTING_LOG_CODES.TASKS_ALERT_DELETION_ES_TASK_CLEANUP_FAILED,
      });
    }
  }

  private audit(spaceId: string, { alertsDeleted }: AlertDeletionCleanup, failure?: Error): void {
    this.security.audit.withoutRequest.log({
      message: failure
        ? `Failed attempt to delete alerts in space [id=${spaceId}] after deleting ${alertsDeleted} alerts`
        : `System has deleted ${alertsDeleted} alerts in space [id=${spaceId}]`,
      event: {
        action: ALERT_DELETION_AUDIT_ACTION,
        category: ['database'],
        type: ['deletion'],
        outcome: failure ? 'failure' : 'success',
      },
      kibana: { space_id: spaceId },
      ...(failure ? { error: { code: failure.name, message: failure.message } } : {}),
    });
  }
}
