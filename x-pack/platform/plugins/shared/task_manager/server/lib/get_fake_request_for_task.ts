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
import { TaskFakeRequestError } from './errors';
import { SERVICE_ACCOUNT_CREDENTIAL_TYPE } from './service_account_credential';

/** What the caller expects of the task whose request it asks for. */
export interface FakeRequestForTaskExpectation {
  taskType: string;
  /** Each entry must equal the task's param of the same name. */
  params: Readonly<Record<string, unknown>>;
}

interface GetFakeRequestForTaskOpts {
  taskId: string;
  expected: FakeRequestForTaskExpectation;
  taskStore: Pick<TaskStore, 'getWithDecryptedApiKeys'>;
  apiKeyStrategy: Pick<ApiKeyStrategy, 'getApiKeyForFakeRequest'>;
  enrichFakeRequest?: FakeRequestEnricher;
}

/**
 * Returns the request Task Manager would build to run the task, after checking the task is the one
 * the caller expects. The check and the request use the same read of the task.
 */
export const getFakeRequestForTask = async ({
  taskId,
  expected,
  taskStore,
  apiKeyStrategy,
  enrichFakeRequest,
}: GetFakeRequestForTaskOpts): Promise<KibanaRequest> => {
  const task = await taskStore.getWithDecryptedApiKeys(taskId);

  if (task.taskType !== expected.taskType) {
    throw new TaskFakeRequestError(
      taskId,
      `expected task type "${expected.taskType}" but found "${task.taskType}"`
    );
  }
  const mismatchedParam = Object.keys(expected.params).find(
    (name) => !isEqual(task.params[name], expected.params[name])
  );
  if (mismatchedParam !== undefined) {
    throw new TaskFakeRequestError(taskId, `param "${mismatchedParam}" doesn't match`);
  }
  if (task.credential?.type === SERVICE_ACCOUNT_CREDENTIAL_TYPE) {
    throw new TaskFakeRequestError(taskId, 'the task runs as a service account');
  }

  const { userScope } = task;
  const request = buildTaskFakeRequest({
    apiKey: apiKeyStrategy.getApiKeyForFakeRequest(task),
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
