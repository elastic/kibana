/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  SavedObjectsBulkResponse,
  SavedObjectsClientContract,
  Logger,
} from '@kbn/core/server';
import type { StoredAcl } from '@kbn/ols';
import type { SpaceId } from '@kbn/core-spaces-common';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { TaskPriority, TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import type { RawAction, ActionTypeRegistryContract, InMemoryConnector } from './types';
import { ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE } from './constants/saved_objects';
import type { ExecuteOptions as ActionExecutorOptions } from './lib/action_executor';
import { extractSavedObjectReferences, isSavedObjectExecutionSource } from './lib';
import type { ActionsConfigurationUtilities } from './actions_config';
import { hasReachedTheQueuedActionsLimit } from './lib/has_reached_queued_actions_limit';

interface CreateExecuteFunctionOptions {
  taskManager: TaskManagerStartContract;
  isESOCanEncrypt: boolean;
  actionTypeRegistry: ActionTypeRegistryContract;
  inMemoryConnectors: InMemoryConnector[];
  configurationUtilities: ActionsConfigurationUtilities;
  logger: Logger;
}

export interface ExecuteOptions extends Pick<
  ActionExecutorOptions,
  'params' | 'source' | 'relatedSavedObjects' | 'consumer'
> {
  id: string;
  uuid?: string;
  spaceId: SpaceId;
  apiKeyId?: string;
  apiKey: string | null;
  /**
   * Id of the UIAM API key in `apiKey`. Persisted so the alerting API key invalidation task can
   * see this pending execution still needs the key; `apiKeyId` only ever holds an Elasticsearch
   * key id, so a UIAM key stored there would be invisible to the in-use check.
   *
   * Callers must set this only when `apiKey` is that UIAM key. Setting it for an execution that
   * authenticates with something else records a claim on a key the execution never presents,
   * which keeps an otherwise unused key alive.
   */
  uiamApiKeyId?: string;
  /**
   * True when `apiKey` is an external (user-created Cloud) UIAM API key. Marks the execution
   * fake request so the Elasticsearch cluster client does not attach the UIAM shared secret,
   * which UIAM rejects for external keys.
   */
  uiamApiKeyExternal?: boolean;
  executionId: string;
  actionTypeId: string;
  priority?: TaskPriority;
}

interface ActionTaskParams extends Pick<
  ActionExecutorOptions,
  'actionId' | 'params' | 'consumer' | 'relatedSavedObjects'
> {
  apiKey: string | null;
  executionId: string;
}

export interface GetConnectorsResult {
  connector: InMemoryConnector | RawAction;
  isInMemory: boolean;
  id: string;
  acl?: StoredAcl;
}

export type ExecutionEnqueuer<T> = (
  unsecuredSavedObjectsClient: SavedObjectsClientContract,
  options: ExecuteOptions
) => Promise<T>;

/**
 * Throws unless the caller can run every stored connector it is about to enqueue.
 */
export type EnsureConnectorsUsable = (
  connectors: Array<{ id: string; acl?: StoredAcl }>
) => Promise<void>;

export type BulkExecutionEnqueuer<T> = (
  unsecuredSavedObjectsClient: SavedObjectsClientContract,
  actionsToExectute: ExecuteOptions[],
  ensureConnectorsUsable?: EnsureConnectorsUsable
) => Promise<T>;

export enum ExecutionResponseType {
  SUCCESS = 'success',
  QUEUED_ACTIONS_LIMIT_ERROR = 'queuedActionsLimitError',
  CONNECTOR_NOT_FOUND_ERROR = 'connectorNotFoundError',
}

export interface ExecutionResponse {
  errors: boolean;
  items: ExecutionResponseItem[];
}

export interface ExecutionResponseItem {
  id: string;
  uuid?: string;
  actionTypeId: string;
  response: ExecutionResponseType;
}

export function createBulkExecutionEnqueuerFunction({
  taskManager,
  actionTypeRegistry,
  isESOCanEncrypt,
  inMemoryConnectors,
  configurationUtilities,
  logger,
}: CreateExecuteFunctionOptions): BulkExecutionEnqueuer<ExecutionResponse> {
  return async function execute(
    unsecuredSavedObjectsClient: SavedObjectsClientContract,
    actionsToExecute: ExecuteOptions[],
    ensureConnectorsUsable?: EnsureConnectorsUsable
  ) {
    if (!isESOCanEncrypt) {
      throw new Error(
        `Unable to execute actions because the Encrypted Saved Objects plugin is missing encryption key. Please set xpack.encryptedSavedObjects.encryptionKey in the kibana.yml or use the bin/kibana-encryption-keys command.`
      );
    }

    const { hasReachedLimit, numberOverLimit } = await hasReachedTheQueuedActionsLimit(
      taskManager,
      configurationUtilities,
      actionsToExecute.length
    );
    let actionsOverLimit: ExecuteOptions[] = [];
    if (hasReachedLimit) {
      actionsOverLimit = actionsToExecute.splice(
        actionsToExecute.length - numberOverLimit,
        numberOverLimit
      );
    }

    const actionTypeIds: Record<string, string> = {};
    const spaceIds: Record<string, SpaceId> = {};
    const connectorIsInMemory: Record<string, boolean> = {};
    const connectorIds = [...new Set(actionsToExecute.map((action) => action.id))];
    const { connectors, notFoundConnectorIds } = await getConnectors(
      unsecuredSavedObjectsClient,
      inMemoryConnectors,
      connectorIds
    );
    // Checked before anything is queued, so an execution the caller cannot run never waits in the
    // queue. Execution checks again, because access can change in between.
    await ensureConnectorsUsable?.(
      connectors.filter(({ isInMemory }) => !isInMemory).map(({ id, acl }) => ({ id, acl }))
    );
    const runnableActions: ExecuteOptions[] = [];

    // A connector that no longer exists must not block the actions of the other connectors.
    for (const id of notFoundConnectorIds) {
      logger.warn(`Skipped the actions for the connector: ${id}. Error: connector not found.`);
    }
    const actionsWithConnectorNotFound = actionsToExecute.filter((action) =>
      notFoundConnectorIds.has(action.id)
    );

    for (const c of connectors) {
      const { id, connector, isInMemory } = c;
      const { actionTypeId, name } = connector;

      try {
        validateConnector({ id, connector, actionTypeRegistry });
      } catch (e) {
        logger.warn(`Skipped the actions for the connector: ${name} (${id}). Error: ${e.message}`);
        continue;
      }

      const actionsWithCurrentConnector = actionsToExecute.filter((action) => action.id === id);

      if (actionsWithCurrentConnector.length > 0) {
        runnableActions.push(...actionsWithCurrentConnector);
      }

      actionTypeIds[id] = actionTypeId;
      connectorIsInMemory[id] = isInMemory;
    }

    const actions = runnableActions.map((actionToExecute) => {
      // Get saved object references from action ID and relatedSavedObjects
      const { references, relatedSavedObjectWithRefs } = extractSavedObjectReferences(
        actionToExecute.id,
        connectorIsInMemory[actionToExecute.id],
        actionToExecute.relatedSavedObjects
      );

      const executionSourceReference = executionSourceAsSavedObjectReferences(
        actionToExecute.source
      );

      const taskReferences = [];
      if (executionSourceReference.references) {
        taskReferences.push(...executionSourceReference.references);
      }
      if (references) {
        taskReferences.push(...references);
      }

      spaceIds[actionToExecute.id] = actionToExecute.spaceId;

      return {
        type: ACTION_TASK_PARAMS_SAVED_OBJECT_TYPE,
        attributes: {
          actionId: actionToExecute.id,
          params: actionToExecute.params,
          apiKey: actionToExecute.apiKey,
          executionId: actionToExecute.executionId,
          consumer: actionToExecute.consumer,
          relatedSavedObjects: relatedSavedObjectWithRefs,
          apiKeyId: actionToExecute.apiKeyId,
          ...(actionToExecute.uiamApiKeyId ? { uiamApiKeyId: actionToExecute.uiamApiKeyId } : {}),
          ...(actionToExecute.uiamApiKeyExternal !== undefined
            ? { uiamApiKeyExternal: actionToExecute.uiamApiKeyExternal }
            : {}),
          ...(actionToExecute.source ? { source: actionToExecute.source.type } : {}),
        },
        references: taskReferences,
      };
    });

    const actionTaskParamsRecords: SavedObjectsBulkResponse<ActionTaskParams> =
      await unsecuredSavedObjectsClient.bulkCreate(actions, { refresh: false });

    const taskInstances = actionTaskParamsRecords.saved_objects.map((so, index) => {
      if (isSavedObjectErrorResult(so)) {
        throw so.error;
      }
      const actionId = so.attributes.actionId;
      return {
        taskType: `actions:${actionTypeIds[actionId]}`,
        params: {
          spaceId: spaceIds[actionId],
          actionTaskParamsId: so.id,
        },
        state: {},
        scope: ['actions'],
        ...(runnableActions[index]?.priority ? { priority: runnableActions[index].priority } : {}),
      };
    });

    await taskManager.bulkSchedule(taskInstances);

    return {
      errors: actionsOverLimit.length > 0 || actionsWithConnectorNotFound.length > 0,
      items: runnableActions
        .map((a) => ({
          id: a.id,
          uuid: a.uuid,
          actionTypeId: a.actionTypeId,
          response: ExecutionResponseType.SUCCESS,
        }))
        .concat(
          actionsOverLimit.map((a) => ({
            id: a.id,
            uuid: a.uuid,
            actionTypeId: a.actionTypeId,
            response: ExecutionResponseType.QUEUED_ACTIONS_LIMIT_ERROR,
          }))
        )
        .concat(
          actionsWithConnectorNotFound.map((a) => ({
            id: a.id,
            uuid: a.uuid,
            actionTypeId: a.actionTypeId,
            response: ExecutionResponseType.CONNECTOR_NOT_FOUND_ERROR,
          }))
        ),
    };
  };
}

function validateConnector({
  id,
  connector,
  actionTypeRegistry,
}: {
  id: string;
  connector: InMemoryConnector | RawAction;
  actionTypeRegistry: ActionTypeRegistryContract;
}) {
  const { name, isMissingSecrets, actionTypeId } = connector;

  if (isMissingSecrets) {
    throw new Error(
      `Unable to execute action because no secrets are defined for the "${name}" connector.`
    );
  }

  if (!actionTypeRegistry.isActionExecutable(id, actionTypeId, { notifyUsage: true })) {
    actionTypeRegistry.ensureActionTypeEnabled(actionTypeId);
  }
}

function executionSourceAsSavedObjectReferences(executionSource: ActionExecutorOptions['source']) {
  return isSavedObjectExecutionSource(executionSource)
    ? {
        references: [
          {
            name: 'source',
            ...executionSource.source,
          },
        ],
      }
    : {};
}

async function getConnectors(
  unsecuredSavedObjectsClient: SavedObjectsClientContract,
  inMemoryConnectors: InMemoryConnector[],
  connectorIds: string[]
): Promise<{ connectors: GetConnectorsResult[]; notFoundConnectorIds: Set<string> }> {
  const result: GetConnectorsResult[] = [];
  const notFoundConnectorIds = new Set<string>();

  const connectorIdsToFetch = [];
  for (const connectorId of connectorIds) {
    const pcConnector = inMemoryConnectors.find((connector) => connector.id === connectorId);

    if (pcConnector) {
      result.push({ connector: pcConnector, isInMemory: true, id: connectorId });
    } else {
      connectorIdsToFetch.push(connectorId);
    }
  }

  if (connectorIdsToFetch.length > 0) {
    const bulkGetResult = await unsecuredSavedObjectsClient.bulkGet<RawAction>(
      connectorIdsToFetch.map((id) => ({
        id,
        type: 'action',
      }))
    );

    for (const item of bulkGetResult.saved_objects) {
      if (isSavedObjectErrorResult(item)) {
        if (item.error.statusCode !== 404) throw item.error;
        notFoundConnectorIds.add(item.id);
        continue;
      }
      result.push({
        isInMemory: false,
        connector: item.attributes,
        id: item.id,
        acl: item.acl,
      });
    }
  }

  return { connectors: result, notFoundConnectorIds };
}
