/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/*
 * This module contains helpers for managing the task manager storage layer.
 */
import murmurhash from 'murmurhash';
import { v4 } from 'uuid';
import { Subject } from 'rxjs';
import { omit, defaults, get } from 'lodash';
import type { SavedObjectError } from '@kbn/core-saved-objects-common';

import type { estypes } from '@elastic/elasticsearch';
import type {
  SavedObjectsBulkDeleteResponse,
  Logger,
  SavedObjectsServiceStart,
  SavedObjectsClientContract,
  SecurityServiceStart,
  KibanaRequest,
  SavedObject,
  ISavedObjectsSerializer,
  SavedObjectsRawDoc,
  ISavedObjectsRepository,
  ElasticsearchClient,
  SavedObjectErrorResult,
  SavedObjectsBulkCreateObject,
  SavedObjectsBulkResponse,
  SavedObjectsBulkUpdateObject,
} from '@kbn/core/server';

import {
  isSavedObjectErrorResult,
  SavedObjectsErrorHelpers,
  SECURITY_EXTENSION_ID,
  SPACES_EXTENSION_ID,
} from '@kbn/core/server';

import type { EncryptedSavedObjectsClient } from '@kbn/encrypted-saved-objects-shared';

import { decodeRequestVersion, encodeVersion } from '@kbn/core-saved-objects-base-server-internal';
import { brandSpaceId } from '@kbn/core-spaces-common';
import { nodeBuilder } from '@kbn/es-query';
import type { ExecutionContextStart } from '@kbn/core/server';

import type { Result } from './lib/result_type';
import { asOk, asErr } from './lib/result_type';
import { MAX_RETRIES } from './lib/retryable_bulk_update';
import type { ExecutionContextRunner } from './lib/execution_context';
import { getExecutionContextRunner } from './lib/execution_context';

import type {
  ConcreteTaskInstance,
  ConcreteTaskInstanceVersion,
  TaskInstance,
  TaskLifecycle,
  SerializedConcreteTaskInstance,
  PartialConcreteTaskInstance,
  PartialSerializedConcreteTaskInstance,
  ApiKeyOptions,
  TaskCredential,
  TaskInstanceWithId,
  TaskClaimCandidate,
  TaskCost,
} from './task';
import {
  TaskStatus,
  TaskLifecycleResult,
  getInstanceCostFromTaskCost,
  getTaskCostFromInstance,
} from './task';
import type { TaskTypeDictionary } from './task_type_dictionary';
import type { AdHocTaskCounter } from './lib/adhoc_task_counter';
import { TaskValidator } from './task_validator';
import { claimSort } from './queries/mark_available_tasks_as_claimed';
import { MAX_PARTITIONS } from './lib/task_partitioner';
import type { ErrorOutput } from './lib/bulk_operation_buffer';
import {
  BulkUpdateError,
  MsearchError,
  TaskCredentialMismatchError,
  getUnreadableTaskError,
} from './lib/errors';
import { TASK_SO_NAME, INVALIDATE_API_KEY_SO_NAME } from './saved_objects';
import type { ApiKeyStrategy, ApiKeySOFields, InvalidationTarget } from './api_key_strategy';
import { getFirstRunAt } from './lib/get_first_run_at';
import { isInterval } from './lib/intervals';
import {
  getServiceAccountCredentialAttributes,
  SERVICE_ACCOUNT_CREDENTIAL_TYPE,
} from './lib/service_account_credential';

export interface StoreOpts {
  esClient: ElasticsearchClient;
  index: string;
  taskManagerId: string;
  definitions: TaskTypeDictionary;
  savedObjectsRepository: ISavedObjectsRepository;
  savedObjectsService: SavedObjectsServiceStart;
  serializer: ISavedObjectsSerializer;
  adHocTaskCounter: AdHocTaskCounter;
  allowReadingInvalidState: boolean;
  logger: Logger;
  security: SecurityServiceStart;
  canEncryptSavedObjects?: boolean;
  esoClient?: EncryptedSavedObjectsClient;
  getIsSecurityEnabled: () => boolean;
  executionContext: ExecutionContextStart;
  apiKeyStrategy: ApiKeyStrategy;
}

export interface SearchOpts {
  search_after?: Array<number | string>;
  size?: number;
  sort?: estypes.Sort;
  query?: estypes.QueryDslQueryContainer;
  seq_no_primary_term?: boolean;
}

export interface AggregationOpts {
  aggs: Record<string, estypes.AggregationsAggregationContainer>;
  query?: estypes.QueryDslQueryContainer;
  runtime_mappings?: estypes.MappingRuntimeFields;
  size?: number;
}

export interface FetchResult {
  docs: ConcreteTaskInstance[];
  versionMap: Map<string, ConcreteTaskInstanceVersion>;
}

export interface ClaimCandidateFetchResult {
  docs: TaskClaimCandidate[];
  versionMap: Map<string, ConcreteTaskInstanceVersion>;
}

// The claim phase only needs metadata to version-check, cost and select candidates, and the
// winners are hydrated again by bulkGet afterwards. Excluding the API key fields also keeps
// decryption off the candidate path entirely.
const CLAIM_CANDIDATE_SOURCE_EXCLUDES = [
  'task.state',
  'task.params',
  'task.apiKey',
  'task.uiamApiKey',
];

export interface BulkUpdateOpts {
  validate: boolean;
  mergeAttributes?: boolean;
  options?: ApiKeyOptions;
}

export type BulkUpdateResult = Result<ConcreteTaskInstance, ErrorOutput>;

export type PartialBulkUpdateResult = Result<PartialConcreteTaskInstance, ErrorOutput>;

type DecryptedTaskApiKeys = Pick<
  SerializedConcreteTaskInstance,
  'apiKey' | 'uiamApiKey' | 'userScope'
> & { version?: string };

const hasDecryptedCredential = (decrypted?: DecryptedTaskApiKeys): boolean =>
  Boolean(decrypted?.apiKey || decrypted?.uiamApiKey);

const hasMatchingDecryptedKeys = (
  task: ConcreteTaskInstance,
  decrypted?: DecryptedTaskApiKeys
): boolean => {
  const expected = task.userScope;
  const actual = decrypted?.userScope;
  if (
    !decrypted ||
    Boolean(task.apiKey) !== Boolean(decrypted.apiKey) ||
    Boolean(task.uiamApiKey) !== Boolean(decrypted.uiamApiKey)
  ) {
    return false;
  }
  if (expected?.credentialBindingId || actual?.credentialBindingId) {
    return expected?.credentialBindingId === actual?.credentialBindingId;
  }
  if (expected && actual && (expected.apiKeyId || expected.uiamApiKeyId)) {
    return expected.apiKeyId === actual.apiKeyId && expected.uiamApiKeyId === actual.uiamApiKeyId;
  }
  return task.version !== undefined && task.version === decrypted.version;
};

export type BulkGetResult = Array<
  Result<ConcreteTaskInstance, { type: string; id: string; error: SavedObjectError }>
>;

type TaskBulkCreateObject = SavedObjectsBulkCreateObject<SerializedConcreteTaskInstance>;
type TaskBulkCreateResult =
  SavedObjectsBulkResponse<SerializedConcreteTaskInstance>['saved_objects'][number];

type ServiceAccountCredentialFields = ReturnType<typeof getServiceAccountCredentialAttributes>;

type BulkScheduleTask =
  | { action: 'conflict'; taskInstance: TaskInstanceWithId; conflict: SavedObjectErrorResult }
  | { action: 'overwrite'; taskInstance: TaskInstanceWithId; version: string }
  | {
      action: 'create';
      taskInstance: TaskInstanceWithId;
      credentialFields?: ServiceAccountCredentialFields;
    };

type BulkScheduleWriteTask = Exclude<BulkScheduleTask, { action: 'conflict' }>;

// `bulkCreate` takes `overwrite` for the whole call, and tasks with a credential are created by
// another client, so each batch is written by its own call.
const BULK_SCHEDULE_WRITE_BATCHES = ['createWithCredential', 'overwrite', 'create'] as const;
type BulkScheduleWriteBatch = (typeof BULK_SCHEDULE_WRITE_BATCHES)[number];

const getBulkScheduleWriteBatch = (task: BulkScheduleWriteTask): BulkScheduleWriteBatch =>
  task.action === 'create' && task.credentialFields ? 'createWithCredential' : task.action;

// Where each task's result is, so the response keeps the order of the input.
type BulkSchedulePlacement =
  | { batch: BulkScheduleWriteBatch; index: number }
  | { conflict: SavedObjectErrorResult };

const getCredentialConflict = (id: string): SavedObjectErrorResult => ({
  id,
  type: 'task',
  error: SavedObjectsErrorHelpers.decorateConflictError(
    new Error(
      `Task "${id}" has a credential and can't be overwritten. Remove it and schedule it again.`
    )
  ).output.payload,
});

const getWriteErrorResult = (id: string, error: Error): SavedObjectErrorResult => ({
  id,
  type: 'task',
  error: SavedObjectsErrorHelpers.isSavedObjectsClientError(error)
    ? error.output.payload
    : { error: 'Internal Server Error', message: error.message, statusCode: 500 },
});

/**
 * Wraps an elasticsearch connection and provides a task manager-specific
 * interface into the index.
 */
export class TaskStore {
  public readonly index: string;
  public readonly taskManagerId: string;
  public readonly errors$ = new Subject<Error>();
  public readonly taskValidator: TaskValidator;

  private esClient: ElasticsearchClient;
  private esoClient?: EncryptedSavedObjectsClient;
  private isEncryptionError?: (error: Error) => boolean;
  private definitions: TaskTypeDictionary;
  private savedObjectsRepository: ISavedObjectsRepository;
  private savedObjectsService: SavedObjectsServiceStart;
  private _invalidationSoClient?: SavedObjectsClientContract;
  private _serviceAccountSoClient?: SavedObjectsClientContract;
  private serializer: ISavedObjectsSerializer;
  private adHocTaskCounter: AdHocTaskCounter;
  private security: SecurityServiceStart;
  private canEncryptSavedObjects?: boolean;
  private getIsSecurityEnabled: () => boolean;
  private logger: Logger;
  private executionContextRunner: ExecutionContextRunner;
  private apiKeyStrategy: ApiKeyStrategy;

  private get invalidationSoClient(): SavedObjectsClientContract {
    if (!this._invalidationSoClient) {
      this._invalidationSoClient = this.savedObjectsService.getUnsafeInternalClient({
        includedHiddenTypes: [INVALIDATE_API_KEY_SO_NAME],
      });
    }
    return this._invalidationSoClient;
  }

  // Creates tasks that run as a service account. Unlike the internal repository it encrypts
  // `encryptedCredential`, and it needs no request.
  private get serviceAccountSoClient(): SavedObjectsClientContract {
    if (!this._serviceAccountSoClient) {
      this._serviceAccountSoClient = this.savedObjectsService.getUnsafeInternalClient({
        includedHiddenTypes: [TASK_SO_NAME],
        excludedExtensions: [SPACES_EXTENSION_ID],
      });
    }
    return this._serviceAccountSoClient;
  }

  /**
   * Constructs a new TaskStore.
   * @param {StoreOpts} opts
   * @prop {esClient} esClient - An elasticsearch client
   * @prop {string} index - The name of the task manager index
   * @prop {TaskDefinition} definition - The definition of the task being run
   * @prop {serializer} - The saved object serializer
   * @prop {savedObjectsRepository} - An instance to the saved objects repository
   */
  constructor(opts: StoreOpts) {
    this.esClient = opts.esClient;
    this.esoClient = opts.esoClient;
    this.index = opts.index;
    this.taskManagerId = opts.taskManagerId;
    this.definitions = opts.definitions;
    this.serializer = opts.serializer;
    this.savedObjectsRepository = opts.savedObjectsRepository;
    this.savedObjectsService = opts.savedObjectsService;
    this.adHocTaskCounter = opts.adHocTaskCounter;
    this.taskValidator = new TaskValidator({
      logger: opts.logger,
      definitions: opts.definitions,
      allowReadingInvalidState: opts.allowReadingInvalidState,
    });
    this.security = opts.security;
    this.canEncryptSavedObjects = opts.canEncryptSavedObjects;
    this.getIsSecurityEnabled = opts.getIsSecurityEnabled;
    this.logger = opts.logger;
    this.apiKeyStrategy = opts.apiKeyStrategy;
    this.executionContextRunner = getExecutionContextRunner(opts.executionContext, {
      name: 'taskStore',
      // individual executions can be specialized with an `id` property ...
    });
  }

  public registerEncryptedSavedObjectsClient(
    client: EncryptedSavedObjectsClient,
    isEncryptionError?: (error: Error) => boolean
  ) {
    this.esoClient = client;
    // More than one plugin registers the client, and not all of them pass the predicate.
    if (isEncryptionError) {
      this.isEncryptionError = isEncryptionError;
    }
  }

  public getEncryptedSavedObjectsClient(): EncryptedSavedObjectsClient | undefined {
    return this.esoClient;
  }

  private canEncryptSo() {
    return !!(this.esoClient && this.canEncryptSavedObjects);
  }

  private validateCanEncryptSavedObjects(request?: KibanaRequest) {
    if (!request) {
      return;
    }
    if (!this.canEncryptSo()) {
      throw Error(
        'Unable to schedule task(s) with API keys because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    }
  }

  private getServiceAccountCredentialAttributes(taskInstance: TaskInstance) {
    const { runAs, taskType } = taskInstance;
    if (!runAs) {
      return undefined;
    }
    if (!this.security.serviceAccounts.isEnabled()) {
      throw new Error(
        'Unable to schedule task(s) with runAs because service accounts are disabled.'
      );
    }
    if (!this.canEncryptSo()) {
      throw new Error(
        'Unable to schedule task(s) with runAs because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    }
    const attributes = getServiceAccountCredentialAttributes(runAs);
    if (!this.definitions.get(taskType)?.runAs?.workloadTypes.includes(runAs.workloadType)) {
      throw new Error(
        `Task type "${taskType}" does not allow runAs with workload type "${runAs.workloadType}".`
      );
    }
    return attributes;
  }

  private getSoClientForCreate(options: ApiKeyOptions) {
    if (options.request && this.getIsSecurityEnabled()) {
      return this.savedObjectsService.getScopedClient(options.request, {
        includedHiddenTypes: [TASK_SO_NAME],
        excludedExtensions: [SECURITY_EXTENSION_ID, SPACES_EXTENSION_ID],
      });
    }
    return this.savedObjectsRepository;
  }

  private async regenerateApiKeyFromRequest(docs: ConcreteTaskInstance[], options?: ApiKeyOptions) {
    const hasEncryptedFields = docs.some(docHasEncryptedApiKey);
    const invalidationTargets: Array<{
      taskId: string;
      targets: InvalidationTarget[];
    }> = [];
    let apiKeySOFieldsMap: Map<string, ApiKeySOFields> | null = null;

    // If a task with an API key is updated with a request
    if (
      (hasEncryptedFields || options?.requireNewApiKey) &&
      options?.request &&
      options.regenerateApiKey
    ) {
      const docsWithApiKeys: ConcreteTaskInstance[] = [];

      docs.forEach((taskInstance) => {
        if (
          (docHasEncryptedApiKey(taskInstance) || options.requireNewApiKey) &&
          taskInstance.credential?.type !== SERVICE_ACCOUNT_CREDENTIAL_TYPE &&
          (!options.requireNewApiKey ||
            (!taskInstance.credential && !taskInstance.encryptedCredential))
        ) {
          docsWithApiKeys.push(taskInstance);
          const targets = this.apiKeyStrategy.getApiKeyIdsForInvalidation(taskInstance);
          if (targets.length > 0) {
            const { id, status, startedAt } = taskInstance;
            const runningTask =
              status === TaskStatus.Running && startedAt
                ? // Set when replacing the key while the task is running. Together they
                  // identify that run, so invalidation can wait until the task finishes.
                  { taskId: id, taskStartedAt: startedAt.toISOString() }
                : {};
            invalidationTargets.push({
              taskId: id,
              targets: targets.map((target) => ({ ...target, ...runningTask })),
            });
          }
        }
      });

      // and create new API keys using the new request
      if (docsWithApiKeys.length) {
        apiKeySOFieldsMap = await this.grantApiKeysFromRequest(docsWithApiKeys, options);
      }
    }

    return { apiKeySOFieldsMap, invalidationTargets };
  }

  private getSoClientForUpdate(docs: ConcreteTaskInstance[], options?: ApiKeyOptions) {
    const hasEncryptedFields = docs.some(docHasEncryptedApiKey);

    // If a task with an API key is updated without a request, throw an error.
    if (hasEncryptedFields && !options?.request) {
      throw new Error(
        'Request is not defined but some of the tasks have API key or user scope. Cannot get the encrypted saved objects repository to bulk update tasks.'
      );
    }

    const needsScopedClient = hasEncryptedFields || options?.requireNewApiKey;
    if (options?.request && !needsScopedClient) {
      this.logger.debug(
        'Request is defined but none of the tasks have API key or user scope. Using regular saved objects repository to bulk update tasks.'
      );
    }

    // Return scoped client if request is defined AND at least one document has encrypted fields
    if (options?.request && this.getIsSecurityEnabled() && needsScopedClient) {
      return this.savedObjectsService.getScopedClient(options.request, {
        includedHiddenTypes: [TASK_SO_NAME],
        excludedExtensions: [SECURITY_EXTENSION_ID, SPACES_EXTENSION_ID],
      });
    }

    return this.savedObjectsRepository;
  }

  /**
   * Whether a scheduling call with these options will grant API keys. Guards on the grant path
   * (like the ensureScheduled existence pre-check) must use this predicate rather than checking
   * the request themselves, so they cannot drift from the grant condition in
   * `grantApiKeysFromRequest`.
   */
  public willGrantApiKeys(options?: { request?: KibanaRequest }): boolean {
    return Boolean(options?.request) && this.getIsSecurityEnabled();
  }

  private async grantApiKeysFromRequest(
    taskInstances: TaskInstance[],
    options?: ApiKeyOptions
  ): Promise<Map<string, ApiKeySOFields> | null> {
    const request = options?.request;
    if (!this.willGrantApiKeys(options) || !request) {
      return null;
    }

    const createdTargets: InvalidationTarget[] = [];
    try {
      return await this.apiKeyStrategy.grantApiKeys(taskInstances, request, this.security, {
        ...(options?.onEsKey === true ? { onEsKey: true } : {}),
        ...(options?.cloneApiKey === true ? { cloneApiKey: true } : {}),
        ...(options?.refreshApiKey !== undefined ? { refreshApiKey: options.refreshApiKey } : {}),
        onApiKeyCreated: (target) => createdTargets.push(target),
      });
    } catch (e) {
      await this.markApiKeysForInvalidation(createdTargets);
      this.errors$.next(e);
      throw e;
    }
  }

  private async markApiKeysForInvalidation(targets: InvalidationTarget[]) {
    if (!targets.length) {
      return;
    }

    // Best effort, so cleanup can never mask the failure that made it necessary.
    try {
      await this.apiKeyStrategy.markForInvalidation(
        targets,
        this.logger,
        this.invalidationSoClient
      );
    } catch (e) {
      this.logger.error(
        `Failed to mark ${targets.length} unused API keys for invalidation: ${e.message}`
      );
    }
  }

  /**
   * Marks API keys that were granted for a task write that never landed, so the invalidation task
   * can revoke them.
   *
   * API keys are granted before the task document is written, so any failure in between leaves them
   * attached to no task and referenced by nothing. Marking is safe even when a key turns out to be
   * shared with a task that was written successfully (keys are granted per task type, not per task):
   * the invalidation task skips keys still referenced by a live task and retries them later.
   */
  private async invalidateUnpersistedApiKeys(granted: Array<ApiKeySOFields | undefined>) {
    const targets = granted.flatMap((fields) =>
      fields ? this.apiKeyStrategy.getApiKeyIdsForInvalidation(fields) : []
    );

    // Keys are granted per task type and shared across instances, so several failed tasks can
    // carry the same key; queue each key once instead of once per task.
    const uniqueTargets = [...new Map(targets.map((target) => [target.apiKeyId, target])).values()];

    await this.markApiKeysForInvalidation(uniqueTargets);
  }

  private async bulkGetDecryptedTaskApiKeys(
    taskIds: string[]
  ): Promise<Map<string, DecryptedTaskApiKeys>> {
    if (!this.canEncryptSo() || !taskIds.length) {
      return new Map();
    }

    const result = await this.getDecryptedApiKeys(taskIds);

    // the search doesn't wait for refresh, so may miss a newly created key
    const idsOfMissingKeys = taskIds.filter((id) => result.get(id) === undefined);

    if (idsOfMissingKeys.length === 0) return result;

    // do a refresh, and get the remaining keys
    this.logger.warn('Refreshing index to get recently created API keys for tasks');

    // refresh; if that fails, return what we currently have
    try {
      await this.esClient.indices.refresh({ index: this.index });
    } catch (e) {
      this.logger.error(`Error refreshing index ${this.index}: ${e.message}`);
      return result;
    }

    // get the missing keys, a log an error if they continue to be missing
    const missingResult = await this.getDecryptedApiKeys(idsOfMissingKeys);

    for (const id of idsOfMissingKeys) {
      const foundKey = missingResult.get(id);
      if (foundKey === undefined) {
        this.logger.error(`Unable to obtain API key for task ${id} after retry`);
      } else {
        result.set(id, foundKey);
      }
    }

    return result;
  }

  private async getDecryptedApiKeys(taskIds: string[]) {
    const kueryNode = nodeBuilder.or(
      taskIds.map((id) => {
        return nodeBuilder.is(`${TASK_SO_NAME}.id`, `${TASK_SO_NAME}:${id}`);
      })
    );

    const result = new Map<string, DecryptedTaskApiKeys>();
    const finder =
      await this.esoClient!.createPointInTimeFinderDecryptedAsInternalUser<SerializedConcreteTaskInstance>(
        {
          type: TASK_SO_NAME,
          filter: kueryNode,
        }
      );

    for await (const response of finder.find()) {
      response.saved_objects.forEach((savedObject) => {
        result.set(savedObject.id, {
          apiKey: savedObject.attributes.apiKey,
          uiamApiKey: savedObject.attributes.uiamApiKey,
          userScope: savedObject.attributes.userScope,
          version: savedObject.version,
        });
      });
    }

    await finder.close();
    return result;
  }

  /** Whether revoking this task's keys needs a decrypted secret, not only the key ids. */
  private revocationNeedsSecret(task: ConcreteTaskInstance): boolean {
    return this.apiKeyStrategy
      .getApiKeyIdsForInvalidation(task)
      .some(({ uiamApiKey }) => Boolean(uiamApiKey));
  }

  /** Runs a read that can fail on a credential mismatch again, as the task may have changed. */
  private async retryOnCredentialMismatch<T>(read: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await read();
      } catch (error) {
        if (!(error instanceof TaskCredentialMismatchError) || attempt >= MAX_RETRIES) {
          throw error;
        }
      }
    }
  }

  private async bulkGetAndMergeTasksWithDecryptedApiKey(
    tasks: ConcreteTaskInstance[],
    onError?: (taskId: string, error: Error, changedSinceRead: boolean) => void,
    { forRevocation = false }: { forRevocation?: boolean } = {}
  ) {
    const ids: string[] = [];

    tasks.forEach((task) => {
      if (task.apiKey || task.uiamApiKey) {
        ids.push(task.id);
      }
    });

    if (!ids.length) {
      return tasks;
    }

    const decryptedKeysMap = await this.bulkGetDecryptedTaskApiKeys(ids);

    const hydratedTasks = await Promise.all(
      tasks.map(async (task) => {
        if (!task.apiKey && !task.uiamApiKey) {
          return task;
        }
        let decrypted = decryptedKeysMap.get(task.id);
        // The finder can see a different credential from the one on the task snapshot.
        if (!hasMatchingDecryptedKeys(task, decrypted)) {
          // A result without a key means decryption failed for that task, not that another
          // snapshot's credential was seen.
          const finderCandidate = hasDecryptedCredential(decrypted) ? decrypted : undefined;
          // Whether the real-time read failed for a reason that reading again may fix. A failure
          // of the encryption itself (for example a lost key) will not pass.
          let readMayPass = false;
          try {
            const latest =
              await this.esoClient?.getDecryptedAsInternalUser<SerializedConcreteTaskInstance>(
                TASK_SO_NAME,
                task.id
              );
            decrypted = latest && { ...latest.attributes, version: latest.version };
          } catch (error) {
            this.errors$.next(error);
            decrypted = undefined;
            readMayPass = !this.isEncryptionError?.(error);
          }
          // Neither read produced a credential (for example the encryption key was lost), so none
          // from another snapshot can be paired with this task. Return it as stored, unless a
          // removal needs the secret to revoke a key and a failure that may pass left it unread.
          if (!finderCandidate && !hasDecryptedCredential(decrypted)) {
            if (forRevocation && readMayPass && this.revocationNeedsSecret(task)) {
              throw new TaskCredentialMismatchError(task.id);
            }
            return task;
          }
          if (!hasMatchingDecryptedKeys(task, decrypted)) {
            // Only a caller that turns the decrypted key into a request (the claim and the
            // schedule update) passes `onError`. Any other read gets the task as stored, so a
            // credential that cannot be matched does not fail a whole search, get or removal.
            if (!onError) {
              // A removal that has to revoke a key the provider authenticates with the key itself
              // cannot queue the stored ciphertext. The mismatch is transient, so it is retried.
              if (forRevocation && this.revocationNeedsSecret(task)) {
                throw new TaskCredentialMismatchError(task.id);
              }
              return task;
            }
            // A credential that still does not match means the task changed after it was read.
            onError(
              task.id,
              new Error('Unable to decrypt the task API keys for the requested snapshot'),
              hasDecryptedCredential(decrypted)
            );
            return undefined;
          }
        }
        return {
          ...omit(task, 'apiKey', 'uiamApiKey'),
          ...(decrypted?.apiKey ? { apiKey: decrypted.apiKey } : {}),
          ...(decrypted?.uiamApiKey ? { uiamApiKey: decrypted.uiamApiKey } : {}),
        };
      })
    );
    return hydratedTasks.filter((task) => task !== undefined);
  }

  /**
   * Convert ConcreteTaskInstance Ids to match their SavedObject format as serialized
   * in Elasticsearch
   * @param tasks - The task being scheduled.
   */
  public convertToSavedObjectIds(
    taskIds: Array<ConcreteTaskInstance['id']>
  ): Array<ConcreteTaskInstance['id']> {
    return taskIds.map((id) => this.serializer.generateRawId(undefined, 'task', id));
  }

  /**
   * Schedules a task.
   *
   * @param task - The task being scheduled.
   */
  public async schedule(
    taskInstance: TaskInstance,
    options?: ApiKeyOptions
  ): Promise<ConcreteTaskInstance> {
    return this.executionContextRunner.run(() => this._schedule(taskInstance, options), {
      id: 'schedule',
    });
  }
  private async _schedule(
    taskInstance: TaskInstance,
    options?: ApiKeyOptions
  ): Promise<ConcreteTaskInstance> {
    try {
      this.validateCanEncryptSavedObjects(options?.request);
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
    this.definitions.ensureHas(taskInstance.taskType);
    const serviceAccountAttributes = this.getServiceAccountCredentialAttributes(taskInstance);

    const apiKeySOFieldsMap =
      (serviceAccountAttributes
        ? null
        : await this.grantApiKeysFromRequest([taskInstance], options)) || new Map();
    const grantedApiKeyFields = apiKeySOFieldsMap.get(taskInstance.id);
    const apiKeySOFields = grantedApiKeyFields || {};

    const soClient = serviceAccountAttributes
      ? this.serviceAccountSoClient
      : this.getSoClientForCreate(options || {});

    let savedObject;
    try {
      const id = taskInstance.id || v4();
      const validatedTaskInstance =
        this.taskValidator.getValidatedTaskInstanceForUpdating(taskInstance);

      savedObject = await soClient.create<SerializedConcreteTaskInstance>(
        'task',
        {
          ...taskInstanceToAttributes(validatedTaskInstance, id),
          ...apiKeySOFields,
          ...serviceAccountAttributes,
          runAt: getFirstRunAt({ taskInstance: validatedTaskInstance, logger: this.logger }),
        },
        { id, refresh: false }
      );
      if (
        get(taskInstance, 'schedule.interval', null) == null &&
        get(taskInstance, 'schedule.rrule', null) == null
      ) {
        this.adHocTaskCounter.increment();
      }
    } catch (e) {
      await this.invalidateUnpersistedApiKeys([grantedApiKeyFields]);
      this.errors$.next(e);
      throw e;
    }

    const result = savedObjectToConcreteTaskInstance(savedObject);

    if (options?.request && !this.getIsSecurityEnabled()) {
      this.logger.info(
        `Trying to schedule task ${result.id} with user scope but security is disabled. Task will run without user scope.`
      );
    }

    return this.taskValidator.getValidatedTaskInstanceFromReading(result);
  }

  /**
   * Bulk schedules a task.
   *
   * @param tasks - The tasks being scheduled.
   */
  public async bulkSchedule(
    taskInstances: TaskInstance[],
    options?: ApiKeyOptions
  ): Promise<ConcreteTaskInstance[]> {
    return this.executionContextRunner.run(() => this._bulkSchedule(taskInstances, options), {
      id: 'bulk-schedule',
    });
  }

  private async _bulkSchedule(
    taskInstances: TaskInstance[],
    options?: ApiKeyOptions
  ): Promise<ConcreteTaskInstance[]> {
    try {
      this.validateCanEncryptSavedObjects(options?.request);
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
    const tasks = await this.planBulkSchedule(taskInstances);

    const taskInstancesToGrant = tasks
      .filter(
        (task) =>
          task.action === 'overwrite' || (task.action === 'create' && !task.credentialFields)
      )
      .map(({ taskInstance }) => taskInstance);
    const apiKeySOFieldsMap: Map<string, ApiKeySOFields> =
      (taskInstancesToGrant.length
        ? await this.grantApiKeysFromRequest(taskInstancesToGrant, options)
        : null) || new Map();

    let writes;
    try {
      writes = this.buildBulkScheduleWrites(tasks, apiKeySOFieldsMap);
    } catch (e) {
      await this.invalidateUnpersistedApiKeys([...apiKeySOFieldsMap.values()]);
      this.errors$.next(e);
      throw e;
    }
    const { objects, placements, omittedTaskApiKeys } = writes;

    const results = await this.executeBulkScheduleWrites(
      objects,
      apiKeySOFieldsMap,
      omittedTaskApiKeys,
      options
    );

    this.adHocTaskCounter.increment(
      tasks.filter(({ taskInstance }) => {
        return get(taskInstance, 'schedule.interval', null) == null;
      }).length
    );

    const savedObjects = placements.map((placement) =>
      'conflict' in placement ? placement.conflict : results[placement.batch][placement.index]
    );

    if (options?.request && !this.getIsSecurityEnabled()) {
      this.logger.info(
        `Trying to bulk schedule tasks ${JSON.stringify(
          savedObjects.map((so) => so.id)
        )} with user scope but security is disabled. Tasks will run without user scope.`
      );
    }

    return savedObjects.map((so) => {
      if (isSavedObjectErrorResult(so)) {
        throw so.error;
      }
      const taskInstance = savedObjectToConcreteTaskInstance(so);
      return this.taskValidator.getValidatedTaskInstanceFromReading(taskInstance);
    });
  }

  // Overwriting an existing id must never replace a task's credential, nor give a task one. Tasks
  // with `runAs` are always created, and the others only overwrite a task read without a
  // credential, at the version that was read.
  private async planBulkSchedule(taskInstances: TaskInstance[]): Promise<BulkScheduleTask[]> {
    // Assign generated ids before granting so every credential remains correlated with the saved
    // object request and response, including per-item failures.
    const taskInstancesWithIds = taskInstances.map((taskInstance) => ({
      ...taskInstance,
      id: taskInstance.id ?? v4(),
    }));
    const credentialFields = taskInstancesWithIds.map((taskInstance) => {
      if (!taskInstance.runAs) {
        return undefined;
      }
      this.definitions.ensureHas(taskInstance.taskType);
      return this.getServiceAccountCredentialAttributes(taskInstance);
    });

    const existingTasks = await this.getExistingTasksToOverwrite(
      taskInstancesWithIds
        .filter((taskInstance, index) => !taskInstance.runAs && taskInstances[index].id)
        .map(({ id }) => id)
    );

    return taskInstancesWithIds.map((taskInstance, index): BulkScheduleTask => {
      const serviceAccountFields = credentialFields[index];
      if (serviceAccountFields) {
        return { action: 'create', taskInstance, credentialFields: serviceAccountFields };
      }
      const existingTask = existingTasks.get(taskInstance.id);
      if (existingTask?.hasCredential) {
        return {
          action: 'conflict',
          taskInstance,
          conflict: getCredentialConflict(taskInstance.id),
        };
      }
      if (existingTask?.version) {
        return { action: 'overwrite', taskInstance, version: existingTask.version };
      }
      return { action: 'create', taskInstance };
    });
  }

  private buildBulkScheduleWrites(
    tasks: BulkScheduleTask[],
    apiKeySOFieldsMap: Map<string, ApiKeySOFields>
  ) {
    const objects: Record<BulkScheduleWriteBatch, TaskBulkCreateObject[]> = {
      createWithCredential: [],
      overwrite: [],
      create: [],
    };
    const placements: BulkSchedulePlacement[] = [];
    // Tasks rejected during local preparation never reach `bulkCreate`, so they get no entry in
    // the bulk response; collect their granted keys here so they are still invalidated.
    const omittedTaskApiKeys: Array<ApiKeySOFields | undefined> = [];

    for (const task of tasks) {
      const { taskInstance } = task;
      this.definitions.ensureHas(taskInstance.taskType);

      if (task.action === 'conflict') {
        placements.push({ conflict: task.conflict });
        continue;
      }

      const batch = getBulkScheduleWriteBatch(task);
      const apiKeySOFields = apiKeySOFieldsMap.get(taskInstance.id);
      try {
        const index = objects[batch].push(this.toBulkCreateObject(task, apiKeySOFields)) - 1;
        placements.push({ batch, index });
      } catch (e) {
        this.logger.error(
          `[TaskStore] An error occured. Task ${taskInstance.id} will not be updated. Error: ${e.message}`
        );
        omittedTaskApiKeys.push(batch === 'createWithCredential' ? undefined : apiKeySOFields);
      }
    }

    return { objects, placements, omittedTaskApiKeys };
  }

  private toBulkCreateObject(
    task: BulkScheduleWriteTask,
    apiKeySOFields?: ApiKeySOFields
  ): TaskBulkCreateObject {
    const { taskInstance } = task;
    const { id } = taskInstance;
    const validatedTaskInstance =
      this.taskValidator.getValidatedTaskInstanceForUpdating(taskInstance);
    const credentialAttributes =
      task.action === 'create' && task.credentialFields ? task.credentialFields : apiKeySOFields;

    return {
      type: 'task',
      attributes: {
        ...taskInstanceToAttributes(validatedTaskInstance, id),
        ...credentialAttributes,
        runAt: getFirstRunAt({ taskInstance: validatedTaskInstance, logger: this.logger }),
      },
      id,
      ...(task.action === 'overwrite' ? { version: task.version } : {}),
    };
  }

  // Settles every write before cleaning up, so a failed write never invalidates the keys of a
  // write that persisted.
  private async executeBulkScheduleWrites(
    objects: Record<BulkScheduleWriteBatch, TaskBulkCreateObject[]>,
    apiKeySOFieldsMap: Map<string, ApiKeySOFields>,
    omittedTaskApiKeys: Array<ApiKeySOFields | undefined>,
    options?: ApiKeyOptions
  ): Promise<Record<BulkScheduleWriteBatch, TaskBulkCreateResult[]>> {
    const soClient = this.getSoClientForCreate(options || {});
    const settledWrites = await Promise.allSettled(
      BULK_SCHEDULE_WRITE_BATCHES.map(
        async (batch): Promise<SavedObjectsBulkResponse<SerializedConcreteTaskInstance>> => {
          if (!objects[batch].length) {
            return { saved_objects: [] };
          }
          const client = batch === 'createWithCredential' ? this.serviceAccountSoClient : soClient;
          return client.bulkCreate<SerializedConcreteTaskInstance>(objects[batch], {
            refresh: false,
            overwrite: batch === 'overwrite',
          });
        }
      )
    );

    const results: Record<BulkScheduleWriteBatch, TaskBulkCreateResult[]> = {
      createWithCredential: [],
      overwrite: [],
      create: [],
    };
    const unpersistedApiKeys = [...omittedTaskApiKeys];
    let writeError: Error | undefined;
    for (const [index, write] of settledWrites.entries()) {
      const batch = BULK_SCHEDULE_WRITE_BATCHES[index];
      const getGrantedApiKeys = (taskId?: string) =>
        batch === 'createWithCredential' || !taskId ? undefined : apiKeySOFieldsMap.get(taskId);
      if (write.status === 'rejected') {
        writeError = writeError ?? write.reason;
        unpersistedApiKeys.push(...objects[batch].map(({ id }) => getGrantedApiKeys(id)));
        continue;
      }
      results[batch] = write.value.saved_objects;
      unpersistedApiKeys.push(
        ...write.value.saved_objects
          .filter(isSavedObjectErrorResult)
          .map(({ id }) => getGrantedApiKeys(id))
      );
    }

    if (unpersistedApiKeys.length) {
      await this.invalidateUnpersistedApiKeys(unpersistedApiKeys);
    }

    if (writeError) {
      this.errors$.next(writeError);
      throw writeError;
    }

    return results;
  }

  private async getExistingTasksToOverwrite(
    ids: string[]
  ): Promise<Map<string, { version?: string; hasCredential: boolean }>> {
    const existingTasks = new Map<string, { version?: string; hasCredential: boolean }>();
    if (!ids.length) {
      return existingTasks;
    }

    let result;
    try {
      result = await this.savedObjectsRepository.bulkGet<SerializedConcreteTaskInstance>(
        ids.map((id) => ({ type: 'task', id }))
      );
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }

    // A task that failed to read for another reason than not existing is created without
    // overwrite, so it fails with a conflict if it does exist.
    for (const so of result.saved_objects) {
      if (!isSavedObjectErrorResult(so)) {
        const { credential, encryptedCredential } = so.attributes;
        existingTasks.set(so.id, {
          version: so.version,
          hasCredential: credential !== undefined || encryptedCredential !== undefined,
        });
      }
    }
    return existingTasks;
  }

  /**
   * Fetches a list of scheduled tasks with default sorting.
   *
   * @param opts - The query options used to filter tasks
   * @param limitResponse - Whether to exclude the task state and params from the source for a smaller respose payload
   */
  public async fetch(
    { sort = [{ 'task.runAt': 'asc' }], ...opts }: SearchOpts = {},
    limitResponse: boolean = false
  ): Promise<FetchResult> {
    return this.search({ ...opts, sort }, limitResponse);
  }

  /**
   * Updates the specified doc in the index, returning the doc
   * with its version up to date.
   *
   * @param {TaskDoc} doc
   * @returns {Promise<TaskDoc>}
   */
  public async update(
    doc: ConcreteTaskInstance,
    options: { validate: boolean; refresh?: boolean }
  ): Promise<ConcreteTaskInstance> {
    return this.executionContextRunner.run(() => this._update(doc, options), {
      id: 'update',
    });
  }

  private async _update(
    doc: ConcreteTaskInstance,
    options: { validate: boolean; refresh?: boolean }
  ): Promise<ConcreteTaskInstance> {
    let updatedSavedObject;
    let attributes;
    try {
      const taskInstance = this.taskValidator.getValidatedTaskInstanceForUpdating(doc, {
        validate: options.validate,
      });
      attributes = taskInstanceToAttributes(taskInstance, doc.id);
      updatedSavedObject = await this.savedObjectsRepository.update<SerializedConcreteTaskInstance>(
        'task',
        doc.id,
        attributes,
        {
          refresh: options.refresh ?? false,
          version: doc.version,
        }
      );
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }

    const result = savedObjectToConcreteTaskInstance(
      // The SavedObjects update api forces a Partial on the `attributes` on the response,
      // but actually returns the whole object that is passed to it, so as we know we're
      // passing in the whole object, this is safe to do.
      // This is far from ideal, but unless we change the SavedObjectsClient this is the best we can do
      { ...updatedSavedObject, attributes: defaults(updatedSavedObject.attributes, attributes) }
    );
    return this.taskValidator.getValidatedTaskInstanceFromReading(result, {
      validate: options.validate,
    });
  }

  /**
   * Updates the specified docs in the index, returning the docs
   * with their versions up to date.
   *
   * @param {Array<TaskDoc>} docs
   * @returns {Promise<Array<TaskDoc>>}
   */
  public async bulkUpdate(
    docs: ConcreteTaskInstance[],
    options: BulkUpdateOpts
  ): Promise<BulkUpdateResult[]> {
    return this.executionContextRunner.run(() => this._bulkUpdate(docs, options), {
      id: 'bulk-update',
    });
  }

  private async _bulkUpdate(
    docs: ConcreteTaskInstance[],
    { validate, mergeAttributes = true, options }: BulkUpdateOpts
  ): Promise<BulkUpdateResult[]> {
    const soClientToUpdate = this.getSoClientForUpdate(docs, options);
    const regenerateResult = await this.regenerateApiKeyFromRequest(docs, options);
    const apiKeySOFieldsMap = regenerateResult.apiKeySOFieldsMap || new Map();
    const { invalidationTargets } = regenerateResult;

    // Docs rejected during local validation never reach `bulkUpdate`, so they get no entry in the
    // bulk response; give them an error result so they're reported, and their regenerated keys
    // invalidated, like any other task that fails to update.
    const omittedDocResults: SavedObjectErrorResult[] = [];
    const newDocs = docs.reduce(
      (acc: Map<string, SavedObjectsBulkUpdateObject<SerializedConcreteTaskInstance>>, doc) => {
        try {
          const taskInstance = this.taskValidator.getValidatedTaskInstanceForUpdating(doc, {
            validate,
          });
          const updatedFields = apiKeySOFieldsMap.get(taskInstance.id);
          // Without security no key can be granted, and a task cannot run as a user there. A refresh
          // then writes no credential at all: the plain repository used without security does not
          // encrypt, so carrying the decrypted old key would store it as plain text.
          const refreshesCredential = options?.requireNewApiKey === true;
          const keyless = refreshesCredential && !this.getIsSecurityEnabled();
          const requireNewApiKey = refreshesCredential && !keyless;
          if (requireNewApiKey && !updatedFields?.apiKey && !updatedFields?.uiamApiKey) {
            throw new Error('Could not refresh the task credentials');
          }
          const apiKey = keyless
            ? undefined
            : requireNewApiKey
              ? updatedFields?.apiKey
              : updatedFields?.apiKey || doc.apiKey;
          const uiamApiKey = keyless
            ? undefined
            : requireNewApiKey
              ? updatedFields?.uiamApiKey
              : updatedFields?.uiamApiKey || doc.uiamApiKey;
          const userScope = keyless ? undefined : updatedFields?.userScope || doc.userScope;
          const { credential, encryptedCredential, unrecognizedCost } = doc;
          // The encryption-aware client can't rewrite such a task: a merged update re-encrypts the
          // API key without credential in its AAD, and a full replace encrypts encryptedCredential
          // twice.
          if (
            (credential !== undefined || encryptedCredential !== undefined) &&
            (apiKey || uiamApiKey)
          ) {
            throw new Error(
              'Task has both a credential and an API key, which this version of Kibana cannot update'
            );
          }

          acc.set(doc.id, {
            type: 'task',
            id: doc.id,
            version: doc.version,
            attributes: {
              ...taskInstanceToAttributes(taskInstance, doc.id),
              ...(apiKey ? { apiKey } : {}),
              ...(uiamApiKey ? { uiamApiKey } : {}),
              ...(userScope ? { userScope } : {}),
              // A full replace drops every attribute it doesn't send. credential is in the AAD, so it
              // and encryptedCredential must be copied unchanged or decryption fails.
              ...(!mergeAttributes && credential !== undefined ? { credential } : {}),
              ...(!mergeAttributes && encryptedCredential !== undefined
                ? { encryptedCredential }
                : {}),
              // A cost tier only a newer version of Kibana knows is kept for that version to read.
              ...(!mergeAttributes && doc.cost === undefined && unrecognizedCost !== undefined
                ? { cost: unrecognizedCost }
                : {}),
            },
            mergeAttributes,
          });
        } catch (e) {
          this.logger.error(
            `[TaskStore] An error occured. Task ${doc.id} will not be updated. Error: ${e.message}`
          );
          omittedDocResults.push({
            id: doc.id,
            type: 'task',
            error: { error: 'Bad Request', message: e.message, statusCode: 400 },
          });
        }
        return acc;
      },
      new Map()
    );

    // The encryption-aware client would encrypt the stored encryptedCredential ciphertext again,
    // so those tasks are written through the plain repository.
    const objectsToUpdate = Array.from(newDocs.values());
    const plainRepositoryObjects =
      soClientToUpdate === this.savedObjectsRepository
        ? []
        : objectsToUpdate.filter(({ attributes }) => attributes.encryptedCredential !== undefined);
    const soClientObjects = objectsToUpdate.filter(
      (object) => !plainRepositoryObjects.includes(object)
    );

    const [soClientWrite, plainRepositoryWrite] = await Promise.allSettled([
      soClientToUpdate.bulkUpdate<SerializedConcreteTaskInstance>(soClientObjects, {
        refresh: false,
      }),
      plainRepositoryObjects.length
        ? this.savedObjectsRepository.bulkUpdate<SerializedConcreteTaskInstance>(
            plainRepositoryObjects,
            { refresh: false }
          )
        : { saved_objects: [] },
    ]);
    const writes = [
      { objects: soClientObjects, write: soClientWrite },
      { objects: plainRepositoryObjects, write: plainRepositoryWrite },
    ];

    const writeErrors = writes.flatMap(({ write }) =>
      write.status === 'rejected' ? [write.reason] : []
    );
    writeErrors.forEach((e) => this.errors$.next(e));
    const hasPersistedWrite = writes.some(
      ({ objects, write }) => objects.length > 0 && write.status === 'fulfilled'
    );
    if (writeErrors.length && !hasPersistedWrite) {
      await this.invalidateUnpersistedApiKeys([...apiKeySOFieldsMap.values()]);
      throw writeErrors[0];
    }

    // A failed write fails only its own tasks, so the other write's results are kept.
    const updatedSavedObjects = [
      ...writes.flatMap(({ objects, write }) =>
        write.status === 'fulfilled'
          ? write.value.saved_objects
          : objects.map(({ id }) => getWriteErrorResult(id, write.reason))
      ),
      ...omittedDocResults,
    ];

    const allInvalidationTargets: InvalidationTarget[] = [];

    const updates = updatedSavedObjects.map((updatedSavedObject) => {
      if (isSavedObjectErrorResult(updatedSavedObject)) {
        // The regenerated key never made it onto the task, so nothing references it. Queue it
        // alongside the replaced keys below rather than leaving it orphaned.
        const granted = apiKeySOFieldsMap.get(updatedSavedObject.id);
        if (granted) {
          allInvalidationTargets.push(...this.apiKeyStrategy.getApiKeyIdsForInvalidation(granted));
        }
        return asErr({
          type: 'task',
          id: updatedSavedObject.id,
          error: updatedSavedObject.error,
        });
      }

      const taskInstance = savedObjectToConcreteTaskInstance({
        ...updatedSavedObject,
        attributes: defaults(
          updatedSavedObject.attributes,
          newDocs.get(updatedSavedObject.id)?.attributes as SerializedConcreteTaskInstance
        ),
      });
      const result = this.taskValidator.getValidatedTaskInstanceFromReading(taskInstance, {
        validate,
      });
      const entry = invalidationTargets.find((t) => t.taskId === updatedSavedObject.id);
      if (entry) {
        allInvalidationTargets.push(...entry.targets);
      }
      return asOk(result);
    });

    if (allInvalidationTargets.length) {
      await this.apiKeyStrategy.markForInvalidation(
        allInvalidationTargets,
        this.logger,
        this.invalidationSoClient
      );
    }

    return updates;
  }

  public async bulkPartialUpdate(
    docs: PartialConcreteTaskInstance[]
  ): Promise<PartialBulkUpdateResult[]> {
    return this.executionContextRunner.run(() => this._bulkPartialUpdate(docs), {
      id: 'bulk-partial-update',
    });
  }

  private async _bulkPartialUpdate(
    docs: PartialConcreteTaskInstance[]
  ): Promise<PartialBulkUpdateResult[]> {
    if (docs.length === 0) {
      return [];
    }

    const bulkBody = [];
    const updatedDocs: PartialConcreteTaskInstance[] = [];
    for (const doc of docs) {
      if (doc.schedule?.interval && !isInterval(doc.schedule.interval)) {
        this.logger.error(
          `[TaskStore] Invalid interval "${doc.schedule.interval}". Task ${doc.id} will not be updated.`
        );
        continue;
      }
      updatedDocs.push(doc);
      bulkBody.push({
        update: {
          _id: `task:${doc.id}`,
          ...(doc.version ? decodeRequestVersion(doc.version) : {}),
        },
      });
      bulkBody.push({
        doc: {
          task: partialTaskInstanceToAttributes(doc),
        },
      });
    }

    let result: estypes.BulkResponse;
    try {
      result = await this.esClient.bulk({ index: this.index, refresh: false, body: bulkBody });
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }

    return result.items.map((item, index) => {
      const malformedResponseType = 'malformed response';

      if (!item.update || !item.update._id) {
        const err = new BulkUpdateError({
          message: malformedResponseType,
          type: malformedResponseType,
          statusCode: 500,
        });
        this.errors$.next(err);
        return asErr({
          type: 'task',
          id: 'unknown',
          error: { type: malformedResponseType },
        });
      }

      const docId = item.update._id.startsWith('task:')
        ? item.update._id.slice(5)
        : item.update._id;

      if (item.update?.error) {
        const err = new BulkUpdateError({
          message: item.update.error.reason ?? undefined, // reason can be null, and we want to keep `message` as string | undefined
          type: item.update.error.type,
          statusCode: item.update.status,
        });
        this.errors$.next(err);
        return asErr({
          type: 'task',
          id: docId,
          status: item.update.status,
          error: item.update.error,
        });
      }

      // Map by position (ES returns items in request order), not by id: all runners
      // share one BufferedTaskStore, so multiple updates for the same task id can be
      // batched here and an id lookup would return the first doc for every one of them.
      const doc = updatedDocs[index];

      return asOk({
        ...doc,
        id: docId,
        version: encodeVersion(item.update._seq_no, item.update._primary_term),
      });
    });
  }

  /**
   * Removes the specified task from the index.
   *
   * @param {string} id
   * @returns {Promise<void>}
   */
  public async remove(id: string, shouldRemove?: () => Promise<boolean>): Promise<void> {
    return this.executionContextRunner.run(
      () => (shouldRemove ? this.removeWhileCurrent(id, shouldRemove) : this._remove(id)),
      { id: 'remove' }
    );
  }

  private async removeWhileCurrent(
    id: string,
    shouldRemove: () => Promise<boolean>
  ): Promise<void> {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const task = await this.getForRemoval(id);
      if (!(await shouldRemove())) {
        return;
      }

      const version = decodeRequestVersion(task.version);
      // Saved Objects delete has no version precondition. Use the same raw index as task claims.
      try {
        await this.esClient.delete({
          index: this.index,
          id: this.serializer.generateRawId(undefined, TASK_SO_NAME, id),
          refresh: false,
          ...version,
        });
      } catch (error) {
        if (error.statusCode === 404) {
          return;
        }
        if (error.statusCode === 409 && attempt < MAX_RETRIES) {
          continue;
        }
        this.errors$.next(error);
        throw error;
      }

      await this.markApiKeysForInvalidation(this.apiKeyStrategy.getApiKeyIdsForInvalidation(task));
      return;
    }
  }

  private async _remove(id: string): Promise<void> {
    const taskInstance = await this.getForRemoval(id);

    if ((taskInstance.apiKey || taskInstance.uiamApiKey) && taskInstance.userScope) {
      const targets = this.apiKeyStrategy.getApiKeyIdsForInvalidation(taskInstance);
      if (targets.length > 0) {
        await this.apiKeyStrategy.markForInvalidation(
          targets,
          this.logger,
          this.invalidationSoClient
        );
      }
    }

    try {
      await this.savedObjectsRepository.delete('task', id, { refresh: false });
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
  }

  /**
   * Bulk removes the specified tasks from the index.
   *
   * @param {SavedObjectsBulkDeleteObject[]} savedObjectsToDelete
   * @returns {Promise<SavedObjectsBulkDeleteResponse>}
   */
  public async bulkRemove(taskIds: string[]): Promise<SavedObjectsBulkDeleteResponse> {
    return this.executionContextRunner.run(() => this._bulkRemove(taskIds), {
      id: 'bulk-remove',
    });
  }

  private async _bulkRemove(taskIds: string[]): Promise<SavedObjectsBulkDeleteResponse> {
    // Unlike bulkGet, a task that can't be read fails the whole removal: deleting it would leave
    // its API keys referenced by nothing, and never invalidated. A read that fails on a
    // credential mismatch starts over from the saved objects, as the tasks may have changed.
    const taskInstances = await this.retryOnCredentialMismatch(async () => {
      const result = await this.bulkGetTaskSavedObjects(taskIds);
      const tasks: ConcreteTaskInstance[] = [];
      result.saved_objects.forEach((task) => {
        if (!isSavedObjectErrorResult(task)) {
          tasks.push(savedObjectToConcreteTaskInstance(task));
        }
      });
      return this.bulkGetAndMergeTasksWithDecryptedApiKey(tasks, undefined, {
        forRevocation: true,
      });
    });
    const allInvalidationTargets: InvalidationTarget[] = [];

    taskInstances.forEach((taskInstance) => {
      if (docHasEncryptedApiKey(taskInstance)) {
        const targets = this.apiKeyStrategy.getApiKeyIdsForInvalidation(taskInstance);
        allInvalidationTargets.push(...targets);
      }
    });

    if (allInvalidationTargets.length) {
      await this.apiKeyStrategy.markForInvalidation(
        allInvalidationTargets,
        this.logger,
        this.invalidationSoClient
      );
    }

    try {
      const savedObjectsToDelete = taskIds.map((taskId) => ({ id: taskId, type: 'task' }));
      return await this.savedObjectsRepository.bulkDelete(savedObjectsToDelete, { refresh: false });
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
  }

  /**
   * Gets a task by id
   *
   * @param {string} id
   * @returns {Promise<ConcreteTaskInstance>}
   */
  public async get(id: string): Promise<ConcreteTaskInstance> {
    return this.executionContextRunner.run(() => this._get(id), {
      id: 'get',
    });
  }

  private async _get(
    id: string,
    options?: { forRevocation?: boolean }
  ): Promise<ConcreteTaskInstance> {
    let result;
    try {
      result = await this.savedObjectsRepository.get<SerializedConcreteTaskInstance>('task', id);
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
    const taskInstance = savedObjectToConcreteTaskInstance(result);
    const tasksWithDecryptedApiKeys = await this.bulkGetAndMergeTasksWithDecryptedApiKey(
      [taskInstance],
      undefined,
      options
    );
    return tasksWithDecryptedApiKeys[0];
  }

  /** Reads a task to remove it, with the secret its provider needs to revoke its keys. */
  private async getForRemoval(id: string): Promise<ConcreteTaskInstance> {
    return this.retryOnCredentialMismatch(() => this._get(id, { forRevocation: true }));
  }

  /**
   * Resolves whether a task document exists, without reading or decrypting its API keys.
   *
   * @param {string} id
   * @returns {Promise<boolean>}
   */
  public async taskExists(id: string): Promise<boolean> {
    return this.executionContextRunner.run(() => this._taskExists(id), {
      id: 'task-exists',
    });
  }

  private async _taskExists(id: string): Promise<boolean> {
    try {
      await this.savedObjectsRepository.get<SerializedConcreteTaskInstance>('task', id);
      return true;
    } catch (e) {
      if (SavedObjectsErrorHelpers.isNotFoundError(e)) {
        return false;
      }
      this.errors$.next(e);
      throw e;
    }
  }

  /**
   * Gets a task's stored credential, without decrypting the task.
   *
   * @param {string} id
   * @returns {Promise<TaskCredential | undefined>}
   */
  public async getCredential(id: string): Promise<TaskCredential | undefined> {
    return this.executionContextRunner.run(() => this._getCredential(id), {
      id: 'get-credential',
    });
  }

  private async _getCredential(id: string): Promise<TaskCredential | undefined> {
    try {
      const { attributes } = await this.savedObjectsRepository.get<SerializedConcreteTaskInstance>(
        'task',
        id
      );
      return attributes.credential;
    } catch (e) {
      if (!SavedObjectsErrorHelpers.isNotFoundError(e)) {
        this.errors$.next(e);
      }
      throw e;
    }
  }

  /**
   * Gets a task's credential by decrypting the task, which fails if the credential was changed
   * after the task was created. Resolves to an error when that integrity check fails, and throws
   * for any other failure.
   *
   * @param {string} id
   * @returns {Promise<Result<TaskCredential, Error>>}
   */
  public async getVerifiedCredential(id: string): Promise<Result<TaskCredential, Error>> {
    return this.executionContextRunner.run(() => this._getVerifiedCredential(id), {
      id: 'get-verified-credential',
    });
  }

  private async _getVerifiedCredential(id: string): Promise<Result<TaskCredential, Error>> {
    const { esoClient, isEncryptionError } = this;
    // Without these, a decryption failure can't be told apart from an outage.
    if (!esoClient || !isEncryptionError || !this.canEncryptSo()) {
      throw new Error(
        'Unable to verify the task credential because the Encrypted Saved Objects plugin has not been registered or is missing encryption key.'
      );
    }

    let attributes: SerializedConcreteTaskInstance;
    try {
      ({ attributes } = await esoClient.getDecryptedAsInternalUser<SerializedConcreteTaskInstance>(
        TASK_SO_NAME,
        id
      ));
    } catch (e) {
      if (isEncryptionError(e)) {
        return asErr(new Error(`Task credential failed its integrity check: ${e.message}`));
      }
      if (!SavedObjectsErrorHelpers.isNotFoundError(e)) {
        this.errors$.next(e);
      }
      throw e;
    }

    // Decryption checks the credential only when there is an encryptedCredential to decrypt.
    const { credential, encryptedCredential } = attributes;
    if (!credential || !encryptedCredential) {
      return asErr(
        new Error('Task credential failed its integrity check: the credential is incomplete')
      );
    }
    return asOk(credential);
  }

  /**
   * Gets tasks by ids
   *
   * @param {Array<string>} ids
   * @returns {Promise<BulkGetResult>}
   */
  public async bulkGet(ids: string[]): Promise<BulkGetResult> {
    return this.executionContextRunner.run(() => this._bulkGet(ids), {
      id: 'bulk-get',
    });
  }

  private async bulkGetTaskSavedObjects(ids: string[]) {
    try {
      return await this.savedObjectsRepository.bulkGet<SerializedConcreteTaskInstance>(
        ids.map((id) => ({ type: 'task', id }))
      );
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
  }

  private async _bulkGet(ids: string[]): Promise<BulkGetResult> {
    const result = await this.bulkGetTaskSavedObjects(ids);

    const tasks: ConcreteTaskInstance[] = [];
    const taskErrors = new Map<string, SavedObjectError>();
    result.saved_objects.forEach((task) => {
      if (!isSavedObjectErrorResult(task)) {
        try {
          tasks.push(savedObjectToConcreteTaskInstance(task));
        } catch (e) {
          taskErrors.set(task.id, getUnreadableTaskError(e.message));
        }
      }
    });

    let tasksWithDecryptedApiKeys = tasks;
    try {
      tasksWithDecryptedApiKeys = await this.bulkGetAndMergeTasksWithDecryptedApiKey(
        tasks,
        (id, error, changedSinceRead) =>
          // A 409 lets callers that retry on conflicts read the task again.
          taskErrors.set(id, {
            error: changedSinceRead ? 'Conflict' : 'Internal Server Error',
            message: error.message,
            statusCode: changedSinceRead ? 409 : 500,
          })
      );
    } catch (e) {
      this.errors$.next(e);
      const decryptionError: SavedObjectError = {
        error: 'Internal Server Error',
        message: `Unable to decrypt the task's API keys: ${e.message}`,
        statusCode: 500,
      };
      tasks
        .filter((task) => task.apiKey || task.uiamApiKey)
        .forEach((task) => taskErrors.set(task.id, decryptionError));
    }

    const taskMap = new Map();
    tasksWithDecryptedApiKeys.forEach((task) => taskMap.set(task.id, task));

    return result.saved_objects.map((task) => {
      if (isSavedObjectErrorResult(task)) {
        return asErr({ id: task.id, type: task.type, error: task.error });
      }
      const error = taskErrors.get(task.id);
      if (error) {
        return asErr({ id: task.id, type: task.type, error });
      }
      return asOk(taskMap.get(task.id));
    });
  }

  /**
   * Gets task version info by ids
   *
   * @param {Array<string>} esIds
   * @returns {Promise<ConcreteTaskInstanceVersion[]>}
   */
  public async bulkGetVersions(ids: string[]): Promise<ConcreteTaskInstanceVersion[]> {
    return this.executionContextRunner.run(() => this._bulkGetVersions(ids), {
      id: 'bulk-get-versions',
    });
  }

  private async _bulkGetVersions(ids: string[]): Promise<ConcreteTaskInstanceVersion[]> {
    let taskVersions: estypes.MgetResponse<never>;
    try {
      taskVersions = await this.esClient.mget<never>(
        {
          index: this.index,
          _source: false,
          ids,
        },
        { retryOnTimeout: false }
      );
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }

    const result = taskVersions.docs.map((taskVersion) => {
      if (isMGetSuccess(taskVersion)) {
        if (!taskVersion.found) {
          return {
            esId: taskVersion._id,
            error: `task "${taskVersion._id}" not found`,
          };
        } else {
          return {
            esId: taskVersion._id,
            seqNo: taskVersion._seq_no,
            primaryTerm: taskVersion._primary_term,
          };
        }
      }

      const type = taskVersion.error?.type || 'unknown type of error';
      const reason = taskVersion.error?.reason || 'unknown reason';
      const error = `error getting version for ${taskVersion._id}: ${type}: ${reason}`;
      return {
        esId: taskVersion._id,
        error,
      };
    });

    return result;
  }

  /**
   * Gets task lifecycle step by id
   *
   * @param {string} id
   * @returns {Promise<void>}
   */
  public async getLifecycle(id: string): Promise<TaskLifecycle> {
    try {
      const task = await this.get(id);
      return task.status;
    } catch (err) {
      if (err.output && err.output.statusCode === 404) {
        return TaskLifecycleResult.NotFound;
      }
      throw err;
    }
  }

  /**
   * Like search(), only runs multiple searches in parallel and returns the combined results as
   * claim candidates, without the task state, params or API keys.
   */
  async msearch(opts: SearchOpts[] = []): Promise<ClaimCandidateFetchResult> {
    return this.executionContextRunner.run(() => this._msearch(opts), {
      id: 'msearch',
    });
  }

  private async _msearch(opts: SearchOpts[] = []): Promise<ClaimCandidateFetchResult> {
    const queries = opts.map(({ sort = [{ 'task.runAt': 'asc' }], ...opt }) => ({
      ...ensureQueryOnlyReturnsTaskObjects({ sort, ...opt }),
      _source: { excludes: CLAIM_CANDIDATE_SOURCE_EXCLUDES },
    }));
    const searches = queries.flatMap((query) => [{}, query]);

    let result: estypes.MsearchResponse<SavedObjectsRawDoc['_source']>;
    try {
      result = await this.esClient.msearch<SavedObjectsRawDoc['_source']>(
        {
          index: this.index,
          ignore_unavailable: true,
          searches,
        },
        { retryOnTimeout: false }
      );
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
    const { responses } = result;

    const versionMap = this.createVersionMap([]);
    let allTasks = new Array<TaskClaimCandidate>();

    for (const response of responses) {
      if (response.status !== 200) {
        const err = new MsearchError(response.status);
        this.errors$.next(err);
        throw err;
      }

      const { hits } = response as estypes.MsearchMultiSearchItem<SavedObjectsRawDoc['_source']>;
      const { hits: tasks } = hits;
      this.addTasksToVersionMap(versionMap, tasks);
      allTasks = allTasks.concat(this.filterClaimCandidates(tasks));
    }

    return { docs: claimSort(this.definitions, allTasks), versionMap };
  }

  public async search(opts: SearchOpts = {}, limitResponse: boolean = false): Promise<FetchResult> {
    return this.executionContextRunner.run(() => this._search(opts, limitResponse), {
      id: 'search',
    });
  }

  private async _search(
    opts: SearchOpts = {},
    limitResponse: boolean = false
  ): Promise<FetchResult> {
    const { query } = ensureQueryOnlyReturnsTaskObjects(opts);

    try {
      const result = await this.esClient.search<SavedObjectsRawDoc['_source']>(
        {
          index: this.index,
          ignore_unavailable: true,
          // Without it a hit has no version, and a decrypted key can only be matched to a task
          // with no key id by version. A caller can still turn it off.
          seq_no_primary_term: true,
          ...opts,
          query,
          ...(limitResponse ? { _source_excludes: ['task.state', 'task.params'] } : {}),
        },
        { retryOnTimeout: false }
      );

      const {
        hits: { hits: tasks },
      } = result;

      const versionMap = this.createVersionMap(tasks);
      const concreteTasks = this.filterTasks(tasks);
      const tasksWithDecryptedApiKeys =
        await this.bulkGetAndMergeTasksWithDecryptedApiKey(concreteTasks);

      return {
        docs: tasksWithDecryptedApiKeys,
        versionMap,
      };
    } catch (e) {
      this.errors$.next(e);
      throw e;
    }
  }

  private filterTasks(
    tasks: Array<estypes.SearchHit<SavedObjectsRawDoc['_source']>>
  ): ConcreteTaskInstance[] {
    return (
      tasks
        // @ts-expect-error @elastic/elasticsearch _source is optional
        .filter((doc) => this.serializer.isRawSavedObject(doc))
        // @ts-expect-error @elastic/elasticsearch _source is optional
        .map((doc) => this.serializer.rawToSavedObject(doc))
        .map((doc) => omit(doc, 'namespace') as SavedObject<SerializedConcreteTaskInstance>)
        .map((doc) => savedObjectToConcreteTaskInstance(doc))
        .filter((doc): doc is ConcreteTaskInstance => !!doc)
    );
  }

  private filterClaimCandidates(
    tasks: Array<estypes.SearchHit<SavedObjectsRawDoc['_source']>>
  ): TaskClaimCandidate[] {
    return (
      tasks
        // @ts-expect-error @elastic/elasticsearch _source is optional
        .filter((doc) => this.serializer.isRawSavedObject(doc))
        // @ts-expect-error @elastic/elasticsearch _source is optional
        .map((doc) => this.serializer.rawToSavedObject(doc))
        .map((doc) => omit(doc, 'namespace') as SavedObject<SerializedConcreteTaskInstance>)
        .map((doc) => savedObjectToTaskClaimCandidate(doc))
    );
  }

  private addTasksToVersionMap(
    versionMap: Map<string, ConcreteTaskInstanceVersion>,
    tasks: Array<estypes.SearchHit<SavedObjectsRawDoc['_source']>>
  ): void {
    for (const task of tasks) {
      if (task._id == null || task._seq_no == null || task._primary_term == null) continue;

      const esId = task._id.startsWith('task:') ? task._id.slice(5) : task._id;
      versionMap.set(esId, {
        esId: task._id,
        seqNo: task._seq_no,
        primaryTerm: task._primary_term,
      });
    }
  }

  private createVersionMap(
    tasks: Array<estypes.SearchHit<SavedObjectsRawDoc['_source']>>
  ): Map<string, ConcreteTaskInstanceVersion> {
    const versionMap = new Map<string, ConcreteTaskInstanceVersion>();
    this.addTasksToVersionMap(versionMap, tasks);
    return versionMap;
  }

  public async aggregate<TSearchRequest extends AggregationOpts>({
    aggs,
    query,
    runtime_mappings,
    size = 0,
  }: TSearchRequest): Promise<estypes.SearchResponse<ConcreteTaskInstance>> {
    return this.executionContextRunner.run(
      () => this._aggregate({ aggs, query, runtime_mappings, size }),
      { id: 'aggregate' }
    );
  }

  private async _aggregate<TSearchRequest extends AggregationOpts>({
    aggs,
    query,
    runtime_mappings,
    size = 0,
  }: TSearchRequest): Promise<estypes.SearchResponse<ConcreteTaskInstance>> {
    const body = await this.esClient.search<
      ConcreteTaskInstance,
      Record<string, estypes.AggregationsAggregate>
    >({
      index: this.index,
      ignore_unavailable: true,
      track_total_hits: true,
      ...ensureAggregationOnlyReturnsEnabledTaskObjects({
        query,
        aggs,
        runtime_mappings,
        size,
      }),
    });
    return body;
  }

  public async getDocVersions(esIds: string[]): Promise<Map<string, ConcreteTaskInstanceVersion>> {
    return this.executionContextRunner.run(() => this._getDocVersions(esIds), {
      id: 'get-doc-versions',
    });
  }

  private async _getDocVersions(
    esIds: string[]
  ): Promise<Map<string, ConcreteTaskInstanceVersion>> {
    const versions = await this._bulkGetVersions(esIds);
    const result = new Map<string, ConcreteTaskInstanceVersion>();
    for (const version of versions) {
      result.set(version.esId, version);
    }
    return result;
  }
}

/**
 * Returns true when a task document holds an encrypted API key credential
 * (either an ES API key or a UIAM API key) together with the `userScope`
 * metadata required to process it. Must be kept in sync with every credential
 * field registered for ESO encryption on the `task` saved object type, except
 * `encryptedCredential`, which is never decrypted or re-encrypted on update.
 */
export function docHasEncryptedApiKey(
  doc: Pick<ConcreteTaskInstance, 'apiKey' | 'uiamApiKey' | 'userScope'>
): boolean {
  return Boolean((doc.apiKey || doc.uiamApiKey) && doc.userScope);
}

function costToAttributes(cost?: TaskCost): Pick<SerializedConcreteTaskInstance, 'cost'> {
  const instanceCost = getInstanceCostFromTaskCost(cost);
  return instanceCost ? { cost: instanceCost } : {};
}

function costFromAttributes(
  cost?: string
): Pick<ConcreteTaskInstance, 'cost' | 'unrecognizedCost'> {
  if (!cost) {
    return {};
  }
  const taskCost = getTaskCostFromInstance(cost);
  return taskCost === undefined ? { unrecognizedCost: cost } : { cost: taskCost };
}

export function taskInstanceToAttributes(
  doc: TaskInstance,
  id: string
): SerializedConcreteTaskInstance {
  return {
    ...omit(
      doc,
      'id',
      'version',
      'userScope',
      'apiKey',
      'uiamApiKey',
      'credential',
      'encryptedCredential',
      'runAs',
      'cost',
      'unrecognizedCost'
    ),
    ...costToAttributes(doc.cost),
    params: JSON.stringify(doc.params || {}),
    state: JSON.stringify(doc.state || {}),
    attempts: (doc as ConcreteTaskInstance).attempts || 0,
    scheduledAt: (doc.scheduledAt || new Date()).toISOString(),
    startedAt: (doc.startedAt && doc.startedAt.toISOString()) || null,
    retryAt: (doc.retryAt && doc.retryAt.toISOString()) || null,
    runAt: (doc.runAt || new Date()).toISOString(),
    status: (doc as ConcreteTaskInstance).status || 'idle',
    partition: doc.partition || murmurhash.v3(id) % MAX_PARTITIONS,
  } as SerializedConcreteTaskInstance;
}

export function partialTaskInstanceToAttributes(
  doc: PartialConcreteTaskInstance
): PartialSerializedConcreteTaskInstance {
  return {
    ...omit(
      doc,
      'id',
      'version',
      'userScope',
      'apiKey',
      'uiamApiKey',
      'credential',
      'encryptedCredential',
      'cost',
      'unrecognizedCost'
    ),
    ...costToAttributes(doc.cost),
    ...(doc.params ? { params: JSON.stringify(doc.params) } : {}),
    ...(doc.state ? { state: JSON.stringify(doc.state) } : {}),
    ...(doc.scheduledAt ? { scheduledAt: doc.scheduledAt.toISOString() } : {}),
    ...(doc.startedAt ? { startedAt: doc.startedAt.toISOString() } : {}),
    ...(doc.retryAt ? { retryAt: doc.retryAt.toISOString() } : {}),
    ...(doc.runAt ? { runAt: doc.runAt.toISOString() } : {}),
  } as PartialSerializedConcreteTaskInstance;
}

export function savedObjectToConcreteTaskInstance(
  savedObject: Omit<SavedObject<SerializedConcreteTaskInstance>, 'references'>
): ConcreteTaskInstance {
  const { userScope, cost, ...attributes } = savedObject.attributes;
  return {
    ...attributes,
    ...costFromAttributes(cost),
    ...(userScope
      ? {
          userScope: {
            ...userScope,
            ...(userScope.spaceId ? { spaceId: brandSpaceId(userScope.spaceId) } : {}),
          },
        }
      : {}),
    id: savedObject.id,
    version: savedObject.version,
    scheduledAt: new Date(savedObject.attributes.scheduledAt),
    runAt: new Date(savedObject.attributes.runAt),
    startedAt: savedObject.attributes.startedAt ? new Date(savedObject.attributes.startedAt) : null,
    retryAt: savedObject.attributes.retryAt ? new Date(savedObject.attributes.retryAt) : null,
    state: parseJSONField(savedObject.attributes.state, 'state', savedObject.id),
    params: parseJSONField(savedObject.attributes.params, 'params', savedObject.id),
  };
}

/**
 * Converts a slimmed saved object from the claim candidate search into a TaskClaimCandidate,
 * dropping rather than parsing the fields excluded from the search source.
 */
export function savedObjectToTaskClaimCandidate(
  savedObject: Omit<SavedObject<SerializedConcreteTaskInstance>, 'references'>
): TaskClaimCandidate {
  const { userScope, cost } = savedObject.attributes;
  return {
    ...omit(savedObject.attributes, 'state', 'params', 'apiKey', 'uiamApiKey', 'userScope', 'cost'),
    ...costFromAttributes(cost),
    ...(userScope
      ? {
          userScope: {
            ...userScope,
            ...(userScope.spaceId ? { spaceId: brandSpaceId(userScope.spaceId) } : {}),
          },
        }
      : {}),
    id: savedObject.id,
    version: savedObject.version,
    scheduledAt: new Date(savedObject.attributes.scheduledAt),
    runAt: new Date(savedObject.attributes.runAt),
    startedAt: savedObject.attributes.startedAt ? new Date(savedObject.attributes.startedAt) : null,
    retryAt: savedObject.attributes.retryAt ? new Date(savedObject.attributes.retryAt) : null,
  };
}

function parseJSONField(json: string, fieldName: string, id: string) {
  try {
    return json ? JSON.parse(json) : {};
  } catch (error) {
    throw new Error(`Task "${id}"'s ${fieldName} field has invalid JSON: ${json}`);
  }
}

function ensureQueryOnlyReturnsTaskObjects(opts: SearchOpts): SearchOpts {
  const originalQuery = opts.query;
  const queryOnlyTasks = { term: { type: 'task' } };
  const query = originalQuery
    ? { bool: { must: [queryOnlyTasks, originalQuery] } }
    : queryOnlyTasks;

  return {
    ...opts,
    query,
  };
}

function ensureAggregationOnlyReturnsEnabledTaskObjects(opts: AggregationOpts): AggregationOpts {
  const originalQuery = opts.query;
  const filterToOnlyTasks = {
    bool: {
      filter: {
        bool: {
          must: [{ term: { type: 'task' } }, { term: { 'task.enabled': true } }],
          must_not: [{ term: { 'task.status': TaskStatus.Unrecognized } }],
        },
      },
    },
  };
  const query = originalQuery
    ? { bool: { must: [filterToOnlyTasks, originalQuery] } }
    : filterToOnlyTasks;
  return {
    ...opts,
    query,
  };
}

function isMGetSuccess(doc: estypes.MgetResponseItem<unknown>): doc is estypes.GetGetResult {
  return (doc as estypes.GetGetResult).found !== undefined;
}
