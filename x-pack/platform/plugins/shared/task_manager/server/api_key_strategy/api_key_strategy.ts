/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Logger,
  SecurityServiceStart,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { isSavedObjectErrorResult } from '@kbn/core/server';
import type { ApiKeyType } from '../config';
import type { ConcreteTaskInstance, TaskInstance, TaskUserScope } from '../task';
import { INVALIDATE_API_KEY_SO_NAME } from '../saved_objects';
import {
  taskManagerUiamTelemetry,
  type CredentialReason,
  type CredentialType,
} from '../otel/uiam_telemetry';

export type { ApiKeyType } from '../config';

export interface ApiKeySOFields {
  apiKey?: string;
  uiamApiKey?: string;
  userScope: TaskUserScope;
}

/** Optional flags passed to {@link ApiKeyStrategy.grantApiKeys}. */
export interface GrantApiKeysOpts {
  /** When true, grant only the Elasticsearch API key (skip UIAM). */
  onEsKey?: boolean;
  /**
   * When true, clone the caller's API key credentials instead of reusing them directly.
   * See {@link ApiKeyOptions.cloneApiKey}.
   */
  cloneApiKey?: boolean;
  /** See {@link ApiKeyOptions.refreshApiKey}. */
  refreshApiKey?: boolean;
  /**
   * Called as soon as Task Manager creates a credential, before the complete grant operation
   * resolves. This lets callers clean up partial successes when a later grant fails.
   */
  onApiKeyCreated?: (target: InvalidationTarget) => void;
}

export interface InvalidationTarget {
  apiKeyId: string;
  uiamApiKey?: string;
  taskId?: string;
  taskStartedAt?: string;
}

/**
 * The credential fields {@link ApiKeyStrategy.getApiKeyIdsForInvalidation} needs, so that both a
 * stored task and a freshly granted key set that was never persisted can be passed to it.
 */
export type ApiKeyInvalidationSource = Pick<
  ConcreteTaskInstance,
  'apiKey' | 'uiamApiKey' | 'userScope'
>;

/**
 * The credential fields {@link ApiKeyStrategy.getApiKeyForFakeRequest} needs, so that both a
 * stored task and an execution credential can select a fake-request key without synthesizing a
 * full task instance.
 */
export interface ApiKeyFakeRequestSource {
  apiKey?: string;
  uiamApiKey?: string;
  userScope?: Pick<TaskUserScope, 'apiKeyCreatedByUser'>;
}

/** Optional flags passed to {@link ApiKeyStrategy.getApiKeyForFakeRequest}. */
export interface GetApiKeyForFakeRequestOpts {
  /**
   * When false, skips emitting `kibana.task_manager.task_run` telemetry.
   * Defaults to true.
   */
  recordTelemetry?: boolean;
}

export interface ApiKeyStrategy {
  readonly shouldGrantUiam: boolean;
  readonly typeToUse: ApiKeyType;

  grantApiKeys(
    taskInstances: TaskInstance[],
    request: KibanaRequest,
    security: SecurityServiceStart,
    opts?: GrantApiKeysOpts
  ): Promise<Map<string, ApiKeySOFields>>;

  getApiKeyForFakeRequest(
    source: ApiKeyFakeRequestSource,
    opts?: GetApiKeyForFakeRequestOpts
  ): string | undefined;

  getApiKeyIdsForInvalidation(source: ApiKeyInvalidationSource): InvalidationTarget[];

  markForInvalidation(
    targets: InvalidationTarget[],
    logger: Logger,
    savedObjectsClient: SavedObjectsClientContract
  ): Promise<void>;
}

/**
 * Returns a recorder for the `kibana.task_manager.task_run.count` OTel counter that
 * only emits for user-scoped task runs — most background tasks never carry credentials
 * and would otherwise flood the `none` series.
 */
export const recordTaskRunCredentialUsage = (source: ApiKeyFakeRequestSource) => {
  const isUserScoped =
    Boolean(source.userScope) || Boolean(source.apiKey) || Boolean(source.uiamApiKey);
  return (credentialType: CredentialType, credentialReason: CredentialReason): void => {
    if (isUserScoped) {
      taskManagerUiamTelemetry.recordTaskRun(credentialType, credentialReason);
    }
  };
};

const buildInvalidationSavedObjects = (targets: InvalidationTarget[]) => {
  const createdAt = new Date().toISOString();
  return targets.map((target) => ({
    attributes: {
      apiKeyId: target.apiKeyId,
      createdAt,
      ...(target.uiamApiKey ? { uiamApiKey: target.uiamApiKey } : {}),
      ...(target.taskId && target.taskStartedAt
        ? { taskId: target.taskId, taskStartedAt: target.taskStartedAt }
        : {}),
    },
    type: INVALIDATE_API_KEY_SO_NAME,
  }));
};

export const markApiKeysForInvalidation = async (
  targets: InvalidationTarget[],
  logger: Logger,
  savedObjectsClient: SavedObjectsClientContract
): Promise<void> => {
  if (targets.length === 0) {
    return;
  }

  try {
    await savedObjectsClient.bulkCreate(buildInvalidationSavedObjects(targets));
  } catch (e) {
    logger.error(`Failed to bulk mark ${targets.length} API keys for invalidation: ${e.message}`);
  }
};

/**
 * Thrown by {@link markApiKeysForInvalidationStrict} when bulk marker creation partially fails
 * or returns an unexpected number of results. Carries any marker saved object IDs that were
 * created so callers preparing a mutation can clean them up best-effort, while rollback paths
 * can leave them intact.
 */
export class MarkApiKeysForInvalidationError extends Error {
  public readonly createdMarkerIds: string[];

  constructor(message: string, createdMarkerIds: string[] = []) {
    super(message);
    this.name = 'MarkApiKeysForInvalidationError';
    this.createdMarkerIds = createdMarkerIds;
  }
}

/**
 * Queues API keys for invalidation and throws if the bulk write fails, returns a mismatched
 * number of results, or reports any per-item error. Returns the created marker saved object IDs.
 */
export const markApiKeysForInvalidationStrict = async (
  targets: InvalidationTarget[],
  savedObjectsClient: SavedObjectsClientContract
): Promise<string[]> => {
  if (targets.length === 0) {
    return [];
  }

  const response = await savedObjectsClient.bulkCreate(buildInvalidationSavedObjects(targets));
  const savedObjects = response?.saved_objects;
  const createdMarkerIds = Array.isArray(savedObjects)
    ? savedObjects
        .filter((so) => !isSavedObjectErrorResult(so) && typeof so.id === 'string')
        .map((so) => so.id)
    : [];

  if (!Array.isArray(savedObjects) || savedObjects.length !== targets.length) {
    throw new MarkApiKeysForInvalidationError(
      `Failed to mark ${targets.length} API keys for invalidation: expected ${targets.length} results, got ${savedObjects?.length ?? 0}`,
      createdMarkerIds
    );
  }

  const failedObjects = savedObjects.filter(isSavedObjectErrorResult);
  if (failedObjects.length > 0) {
    const details = failedObjects
      .map((so) => `${so.error.statusCode}: ${so.error.message}`)
      .join('; ');
    throw new MarkApiKeysForInvalidationError(
      `Failed to mark ${failedObjects.length} of ${targets.length} API keys for invalidation: ${details}`,
      createdMarkerIds
    );
  }

  return createdMarkerIds;
};
