/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { nodeBuilder } from '@kbn/es-query';
import { isEqual, sortBy } from 'lodash';
import { DEFAULT_EXCLUDED_GAP_REASONS } from '../../../../../../common/constants';
import type { RulesClientContext } from '../../../../../rules_client/types';
import type { GapAutoFillSchedulerSO } from '../../../../../data/gap_auto_fill_scheduler/types/gap_auto_fill_scheduler';
import { GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE } from '../../../../../saved_objects';
import {
  gapAutoFillSchedulerAuditEvent,
  GapAutoFillSchedulerAuditAction,
} from '../../../../../rules_client/common/audit_events';
import { WriteOperations, AlertingAuthorizationEntity } from '../../../../../authorization';
import { GAP_AUTO_FILL_SCHEDULER_TASK_TYPE } from '../../../types/scheduler';
import { transformSavedObjectToGapAutoFillSchedulerResult } from '../../transforms';
import type { GapAutoFillSchedulerResponse } from '../../result/types';
import { updateGapAutoFillSchedulerSchema } from './schemas';
import type { UpdateGapAutoFillSchedulerParams } from './types';
import {
  gapAutoFillSchedulerTaskConflictError,
  getGapAutoFillSchedulerSO,
  getGapAutoFillSchedulerTask,
} from '../utils';

const toRuleTypeKey = (ruleType: { type: string; consumer: string }) =>
  `${ruleType.type}:${ruleType.consumer}`;

export async function updateGapAutoFillScheduler(
  context: RulesClientContext,
  params: UpdateGapAutoFillSchedulerParams
): Promise<GapAutoFillSchedulerResponse> {
  try {
    updateGapAutoFillSchedulerSchema.validate(params);
  } catch (error) {
    const { request: _req, ...otherParams } = params;
    throw Boom.badRequest(
      `Error validating gap auto fill scheduler update parameters - ${
        (error as Error).message
      }\nPayload summary: ${JSON.stringify(otherParams)}`
    );
  }

  const soClient = context.unsecuredSavedObjectsClient;
  const taskManager = context.taskManager;
  const schedulerSo = await getGapAutoFillSchedulerSO({
    context,
    id: params.id,
    operation: WriteOperations.UpdateGapAutoFillScheduler,
    authAuditAction: GapAutoFillSchedulerAuditAction.UPDATE,
  });

  const schedulerName = schedulerSo.attributes?.name ?? params.id;
  const existingRuleTypes = schedulerSo.attributes?.ruleTypes ?? [];
  const username = await context.getUserName?.();
  const updatedRuleTypes = params.ruleTypes ?? existingRuleTypes;
  const uniqueRuleTypeIds = new Set(updatedRuleTypes.map(({ type }) => type));

  // Throw error if a rule type is not registered
  for (const ruleTypeId of uniqueRuleTypeIds) {
    context.ruleTypeRegistry.get(ruleTypeId);
  }

  const updatedRuleTypePairs = Array.from(new Set(updatedRuleTypes.map(toRuleTypeKey)));
  if (updatedRuleTypePairs.length > 0) {
    // Build the filter as nodes so caller-provided consumers are matched literally
    const filter = nodeBuilder.or(
      updatedRuleTypePairs.map((pair) =>
        nodeBuilder.is(
          `${GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE}.attributes.ruleTypeConsumerPairs`,
          pair
        )
      )
    );

    const { saved_objects: candidates } = await soClient.find<GapAutoFillSchedulerSO>({
      type: GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
      perPage: updatedRuleTypePairs.length + 1,
      filter,
    });

    const hasConflictingPair = candidates.some((candidate) => candidate.id !== params.id);
    if (hasConflictingPair) {
      throw Boom.conflict(
        `A gap auto fill scheduler already exists for at least one of the specified (rule type, consumer) pairs`
      );
    }
  }

  // Authorize against any newly requested rule types in the update params
  const ruleTypeIdConsumersPairs = params.ruleTypes.map((ruleType) => ({
    ruleTypeId: ruleType.type,
    consumers: [ruleType.consumer],
  }));

  try {
    await context.authorization.bulkEnsureAuthorized({
      ruleTypeIdConsumersPairs,
      operation: WriteOperations.UpdateGapAutoFillScheduler,
      entity: AlertingAuthorizationEntity.Rule,
    });
  } catch (error) {
    context.auditLogger?.log(
      gapAutoFillSchedulerAuditEvent({
        action: GapAutoFillSchedulerAuditAction.UPDATE,
        savedObject: {
          type: GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
          id: params.id,
          name: schedulerName,
        },
        error: error as Error,
      })
    );
    throw error;
  }

  const now = new Date().toISOString();
  const updatedEnabled = params.enabled;
  const updatedSchedule = params.schedule;
  const updatedScope = params.scope !== undefined ? params.scope : schedulerSo.attributes.scope;

  // Task ids are global, so never touch a task that belongs to a scheduler in another space
  const { task: existingTask, isOwnedByCurrentSpace } = await getGapAutoFillSchedulerTask({
    context,
    id: params.id,
  });
  if (existingTask && !isOwnedByCurrentSpace && updatedEnabled) {
    throw gapAutoFillSchedulerTaskConflictError(params.id);
  }
  const ownedTask = existingTask && isOwnedByCurrentSpace ? existingTask : undefined;
  // An unchanged schedule keeps the existing task so a repeated update does not reset its next run
  const taskMatchesUpdate =
    ownedTask !== undefined &&
    ownedTask.schedule?.interval === updatedSchedule.interval &&
    isEqual(sortBy(ownedTask.scope ?? []), sortBy(updatedScope ?? []));
  const updatedAttributes: Partial<GapAutoFillSchedulerSO> = {
    name: params.name,
    enabled: updatedEnabled,
    schedule: updatedSchedule,
    gapFillRange: params.gapFillRange,
    maxBackfills: params.maxBackfills,
    numRetries: params.numRetries,
    scope: updatedScope,
    ruleTypes: updatedRuleTypes,
    ruleTypeConsumerPairs: Array.from(new Set(updatedRuleTypes.map(toRuleTypeKey))),
    excludedReasons:
      params.excludedReasons ??
      schedulerSo.attributes?.excludedReasons ??
      DEFAULT_EXCLUDED_GAP_REASONS,
    updatedAt: now,
    updatedBy: username ?? undefined,
  };

  try {
    await soClient.update<GapAutoFillSchedulerSO>(
      GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
      params.id,
      updatedAttributes
    );
    const updatedSo = await soClient.get<GapAutoFillSchedulerSO>(
      GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
      params.id
    );
    const nextSchedulerName = updatedSo.attributes.name ?? schedulerName;

    if (updatedEnabled) {
      if (ownedTask && !taskMatchesUpdate) {
        await taskManager.removeIfExists(updatedSo.id);
      }
      await taskManager.ensureScheduled(
        {
          id: updatedSo.id,
          taskType: GAP_AUTO_FILL_SCHEDULER_TASK_TYPE,
          schedule: updatedSchedule,
          scope: updatedScope ?? [],
          params: {
            configId: updatedSo.id,
            spaceId: context.spaceId,
          },
          state: {},
        },
        {
          request: params.request,
          // A kept task keeps its next run but must take this caller's credentials, because the
          // runner reads the updated configuration and would otherwise act with the previous caller's key.
          // A key swap is skipped for a running task unless includeRunningTasks is set, and nothing
          // retries it once the task is idle, so the task would otherwise keep the previous key
          // until the next update that lands while it is idle
          regenerateApiKey: true,
          includeRunningTasks: true,
        }
      );
    } else {
      // Decide from the task as it exists after the configuration write, not the earlier snapshot,
      // so a task that a concurrent enable scheduled in between is removed as well. The runner does
      // not read the stored enabled flag, so a surviving task would keep filling gaps.
      const { task: currentTask, isOwnedByCurrentSpace: currentTaskIsOwned } =
        await getGapAutoFillSchedulerTask({ context, id: updatedSo.id });
      if (currentTask && currentTaskIsOwned) {
        await taskManager.removeIfExists(updatedSo.id);
      }
      await context.backfillClient.deleteBackfillsByInitiatorId({
        initiatorId: updatedSo.id,
        namespace: context.namespace,
        unsecuredSavedObjectsClient: soClient,
        shouldUpdateGaps: true,
        internalSavedObjectsRepository: context.internalSavedObjectsRepository,
        eventLogClient: await context.getEventLogClient(),
        eventLogger: context.eventLogger,
        actionsClient: await context.getActionsClient(),
      });
    }

    context.auditLogger?.log(
      gapAutoFillSchedulerAuditEvent({
        action: GapAutoFillSchedulerAuditAction.UPDATE,
        savedObject: {
          type: GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
          id: params.id,
          name: nextSchedulerName,
        },
      })
    );

    return transformSavedObjectToGapAutoFillSchedulerResult({
      savedObject: updatedSo,
    });
  } catch (err) {
    const errorMessage = `Failed to update gap auto fill scheduler by id: ${params.id}`;
    context.logger.error(`${errorMessage} - ${err}`);
    context.auditLogger?.log(
      gapAutoFillSchedulerAuditEvent({
        action: GapAutoFillSchedulerAuditAction.UPDATE,
        savedObject: {
          type: GAP_AUTO_FILL_SCHEDULER_SAVED_OBJECT_TYPE,
          id: params.id,
          name: schedulerName,
        },
        error: err as Error,
      })
    );
    throw Boom.boomify(err as Error, { message: errorMessage });
  }
}
