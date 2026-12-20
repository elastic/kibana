/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import type { KibanaRequest } from '@kbn/core/server';
import type { FakeRequestEnricher } from '@kbn/core-security-server';
import type { ApiKeyStrategy } from '../api_key_strategy';
import { buildTaskFakeRequest } from '../task_running/fake_request_factory';
import type { TaskStore } from '../task_store';
import type { TaskTypeDictionary } from '../task_type_dictionary';
import { TaskFakeRequestError } from './errors';
import { SERVICE_ACCOUNT_CREDENTIAL_TYPE } from './service_account_credential';

/** What the caller expects of the task whose request it asks for. */
export interface FakeRequestForTaskExpectation {
  /** Must be a task type registered with `allowGetFakeRequest: true`. */
  taskType: string;
  /** Non-empty map of defined entries that must each exist on and equal the task's params. */
  params: Readonly<Record<string, unknown>>;
}

interface GetFakeRequestForTaskOpts {
  taskId: string;
  expected: FakeRequestForTaskExpectation;
  definitions: Pick<TaskTypeDictionary, 'get'>;
  taskStore: Pick<TaskStore, 'getWithDecryptedApiKeys'>;
  apiKeyStrategy: Pick<ApiKeyStrategy, 'getApiKeyForFakeRequest'>;
  enrichFakeRequest?: FakeRequestEnricher;
}

/**
 * Returns the request Task Manager would build to run the task, after checking the task type opted
 * in (`allowGetFakeRequest: true`) and the stored task matches `expected`. The check and the
 * request use the same read of the task.
 *
 * - Rejects with `TaskFakeRequestError` when the task type does not allow fake request retrieval,
 *   `expected.params` is empty or contains `undefined`, the task's type or params do not match,
 *   the task runs as a service account, or the task holds no API key.
 * - Propagates Saved Objects errors (e.g. `SavedObjectsErrorHelpers.isNotFoundError` when the task
 *   does not exist) and encryption/storage availability errors from `TaskStore.getWithDecryptedApiKeys`.
 */
export const getFakeRequestForTask = async ({
  taskId,
  expected,
  definitions,
  taskStore,
  apiKeyStrategy,
  enrichFakeRequest,
}: GetFakeRequestForTaskOpts): Promise<KibanaRequest> => {
  if (!definitions.get(expected.taskType)?.allowGetFakeRequest) {
    throw new TaskFakeRequestError(
      taskId,
      `task type "${expected.taskType}" does not allow fake request retrieval`
    );
  }

  const expectedParams = Object.entries(expected.params);
  if (expectedParams.length === 0) {
    throw new TaskFakeRequestError(taskId, 'expected params must not be empty');
  }
  const undefinedParam = expectedParams.find(([, value]) => value === undefined);
  if (undefinedParam) {
    throw new TaskFakeRequestError(taskId, `expected param "${undefinedParam[0]}" must be defined`);
  }

  const task = await taskStore.getWithDecryptedApiKeys(taskId);

  if (task.taskType !== expected.taskType) {
    throw new TaskFakeRequestError(
      taskId,
      `expected task type "${expected.taskType}" but found "${task.taskType}"`
    );
  }
  const mismatchedParam = expectedParams.find(
    ([name, value]) =>
      task.params == null ||
      typeof task.params !== 'object' ||
      !Object.prototype.hasOwnProperty.call(task.params, name) ||
      !isEqual(task.params[name], value)
  );
  if (mismatchedParam !== undefined) {
    throw new TaskFakeRequestError(taskId, `param "${mismatchedParam[0]}" doesn't match`);
  }
  if (task.credential?.type === SERVICE_ACCOUNT_CREDENTIAL_TYPE) {
    throw new TaskFakeRequestError(taskId, 'the task runs as a service account');
  }

  const { userScope } = task;
  const request = buildTaskFakeRequest({
    apiKey: apiKeyStrategy.getApiKeyForFakeRequest(task, { recordTelemetry: false }),
    spaceId: userScope?.spaceId,
    userProfileId: userScope?.userProfileId,
    userName: userScope?.userName,
    uiamApiKeyExternal: userScope?.uiamApiKeyExternal,
    enrichFakeRequest,
  });
  if (!request) {
    throw new TaskFakeRequestError(taskId, 'the task has no API key');
  }
  return request;
};
