/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { createTaskRunError, TaskErrorSource } from '@kbn/task-manager-plugin/server';
import type { ExecutionResponseItem } from '@kbn/actions-plugin/server/create_execute_function';
import { ExecutionResponseType } from '@kbn/actions-plugin/server/create_execute_function';
import { ActionsCompletion } from '@kbn/alerting-state-types';
import { chunk } from 'lodash';
import type { ThrottledActions } from '../../types';
import type { ActionSchedulerOptions, ActionsToSchedule, IActionScheduler } from './types';
import type { Alert } from '../../alert';
import type {
  AlertInstanceContext,
  AlertInstanceState,
  RuleTypeParams,
  RuleTypeState,
  RuleAlertData,
} from '../../../common';
import { getSummaryActionsFromTaskState } from './lib';
import { createTaskRunnerLogger, withAlertingSpan } from '../lib';
import { translations } from '../../constants/translations';
import * as schedulers from './schedulers';

const BULK_SCHEDULE_CHUNK_SIZE = 1000;

export interface RunResult {
  throttledSummaryActions: ThrottledActions;
}

export class ActionScheduler<
  Params extends RuleTypeParams,
  ExtractedParams extends RuleTypeParams,
  RuleState extends RuleTypeState,
  State extends AlertInstanceState,
  Context extends AlertInstanceContext,
  ActionGroupIds extends string,
  RecoveryActionGroupId extends string,
  AlertData extends RuleAlertData,
> {
  private readonly schedulers: Array<
    IActionScheduler<State, Context, ActionGroupIds, RecoveryActionGroupId>
  > = [];

  constructor(
    private readonly context: ActionSchedulerOptions<
      Params,
      ExtractedParams,
      RuleState,
      State,
      Context,
      ActionGroupIds,
      RecoveryActionGroupId,
      AlertData
    >
  ) {
    for (const [_, scheduler] of Object.entries(schedulers)) {
      this.schedulers.push(new scheduler(context));
    }

    // sort schedulers by priority
    this.schedulers.sort((a, b) => a.priority - b.priority);
  }

  public async run({
    activeAlerts,
    recoveredAlerts,
  }: {
    activeAlerts?: Record<string, Alert<State, Context, ActionGroupIds>>;
    recoveredAlerts?: Record<string, Alert<State, Context, RecoveryActionGroupId>>;
  }): Promise<RunResult> {
    const throttledSummaryActions: ThrottledActions = getSummaryActionsFromTaskState({
      actions: this.context.rule.actions,
      summaryActions: this.context.taskInstance.state?.summaryActions,
    });

    const allActionsToScheduleResult: ActionsToSchedule[] = [];
    for (const scheduler of this.schedulers) {
      allActionsToScheduleResult.push(
        ...(await scheduler.getActionsToSchedule({
          activeAlerts,
          recoveredAlerts,
          throttledSummaryActions,
        }))
      );
    }

    if (allActionsToScheduleResult.length === 0) {
      return { throttledSummaryActions };
    }

    let bulkScheduleResponse: ExecutionResponseItem[] = [];

    for (const c of chunk(allActionsToScheduleResult, BULK_SCHEDULE_CHUNK_SIZE)) {
      let enqueueResponse;
      try {
        enqueueResponse = await withAlertingSpan('alerting:bulk-enqueue-actions', () =>
          this.context.actionsClient!.bulkEnqueueExecution(
            c.map((actions) => actions.actionToEnqueue)
          )
        );
      } catch (e) {
        const statusCode = Boom.isBoom(e) ? e.output.statusCode : e?.statusCode;
        if (statusCode === 403 || statusCode === 404) {
          throw createTaskRunError(e, TaskErrorSource.USER);
        }
        throw createTaskRunError(e, TaskErrorSource.FRAMEWORK);
      }
      if (enqueueResponse.errors) {
        bulkScheduleResponse = bulkScheduleResponse.concat(
          enqueueResponse.items.filter((i) => i.response !== ExecutionResponseType.SUCCESS)
        );
      }
    }

    const actionsToNotLog: string[] = [];
    const logger = createTaskRunnerLogger({
      logger: this.context.logger,
      labels: {
        ruleId: this.context.rule.id,
        ruleType: this.context.rule.alertTypeId,
        spaceId: this.context.taskInstance.params.spaceId,
        executionId: this.context.executionId,
        taskInstanceId: this.context.taskInstance.id,
      },
    });

    if (bulkScheduleResponse.length) {
      const notFoundConnectorIds = new Set<string>();
      for (const r of bulkScheduleResponse) {
        if (r.response === ExecutionResponseType.CONNECTOR_NOT_FOUND_ERROR) {
          notFoundConnectorIds.add(r.id);
          this.context.ruleRunMetricsStore.decrementNumberOfTriggeredActions();
          this.context.ruleRunMetricsStore.decrementNumberOfTriggeredActionsByConnectorType(
            r.actionTypeId
          );

          logger.debug(
            `Rule "${this.context.rule.id}" skipped scheduling action "${r.id}" because the connector no longer exists.`
          );

          if (r.uuid) {
            actionsToNotLog.push(r.uuid);
          }
        }
        if (r.response === ExecutionResponseType.QUEUED_ACTIONS_LIMIT_ERROR) {
          this.context.ruleRunMetricsStore.setHasReachedQueuedActionsLimit(true);
          this.context.ruleRunMetricsStore.decrementNumberOfTriggeredActions();
          this.context.ruleRunMetricsStore.decrementNumberOfTriggeredActionsByConnectorType(
            r.actionTypeId
          );
          this.context.ruleRunMetricsStore.setTriggeredActionsStatusByConnectorType({
            actionTypeId: r.actionTypeId,
            status: ActionsCompletion.PARTIAL,
          });

          logger.debug(
            `Rule "${this.context.rule.id}" skipped scheduling action "${r.id}" because the maximum number of queued actions has been reached.`
          );

          const uuid = r.uuid;
          // uuid is typed as optional but in reality it is always
          // populated - https://github.com/elastic/kibana/issues/195255
          if (uuid) {
            actionsToNotLog.push(uuid);
          }
        }
      }

      if (notFoundConnectorIds.size > 0) {
        this.context.ruleResultService
          .getLastRunSetters()
          .addLastRunWarning(
            translations.taskRunner.warning.connectorNotFound([...notFoundConnectorIds].join(', '))
          );
      }
    }

    const actionsToLog = allActionsToScheduleResult.filter(
      (result) => result.actionToLog.uuid && !actionsToNotLog.includes(result.actionToLog.uuid)
    );

    if (actionsToLog.length) {
      for (const action of actionsToLog) {
        this.context.alertingEventLogger.logAction(action.actionToLog);
      }
    }

    return { throttledSummaryActions };
  }
}
