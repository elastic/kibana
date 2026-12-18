/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ConcreteTaskInstance, SerializedConcreteTaskInstance } from '../task';

export type DecryptedTaskApiKeys = Pick<
  SerializedConcreteTaskInstance,
  'apiKey' | 'uiamApiKey' | 'userScope'
> & { version?: string };

/** Whether anything could be decrypted for the task. When nothing was, the task is read as stored. */
export const hasDecryptedCredential = (
  keys: DecryptedTaskApiKeys | undefined
): keys is DecryptedTaskApiKeys => Boolean(keys?.apiKey || keys?.uiamApiKey);

const hasKeyIds = (task: ConcreteTaskInstance): boolean =>
  Boolean(task.userScope?.apiKeyId || task.userScope?.uiamApiKeyId);

const hasSameKeyTypes = (task: ConcreteTaskInstance, keys: DecryptedTaskApiKeys): boolean =>
  Boolean(task.apiKey) === Boolean(keys.apiKey) &&
  Boolean(task.uiamApiKey) === Boolean(keys.uiamApiKey);

const hasSameKeyIds = (task: ConcreteTaskInstance, keys: DecryptedTaskApiKeys): boolean =>
  task.userScope?.apiKeyId === keys.userScope?.apiKeyId &&
  task.userScope?.uiamApiKeyId === keys.userScope?.uiamApiKeyId;

// A task from before key ids were recorded is compared by version, when both are known.
const hasSameVersion = (task: ConcreteTaskInstance, keys: DecryptedTaskApiKeys): boolean =>
  task.version === undefined || keys.version === undefined || task.version === keys.version;

/**
 * Whether decrypted keys belong to the task snapshot they would be merged into. The decrypting
 * search runs apart from the task read, so it can return the keys of an earlier version of a task
 * that has since been replaced.
 */
export const keysBelongToTask = (task: ConcreteTaskInstance, keys: DecryptedTaskApiKeys): boolean =>
  hasSameKeyTypes(task, keys) &&
  (hasKeyIds(task) ? hasSameKeyIds(task, keys) : hasSameVersion(task, keys));

export const withDecryptedKeys = (
  task: ConcreteTaskInstance,
  keys: DecryptedTaskApiKeys | undefined
): ConcreteTaskInstance =>
  keys
    ? {
        ...task,
        ...(keys.apiKey ? { apiKey: keys.apiKey } : {}),
        ...(keys.uiamApiKey ? { uiamApiKey: keys.uiamApiKey } : {}),
      }
    : task;
