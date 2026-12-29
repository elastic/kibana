/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AuthenticatedUser, SecurityServiceStart } from '@kbn/core/server';
import type { KibanaRequest } from '@kbn/core/server';
import { HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';
import { truncate } from 'lodash';
import type { TaskInstance, TaskUserScope } from '../task';
import type { GrantApiKeysOpts } from '../api_key_strategy/api_key_strategy';

export interface APIKeyResult {
  id: string;
  api_key: string;
}

export interface EncodedApiKeyResult {
  apiKey: string;
  apiKeyId: string;
}

export interface ApiKeyAndUserScope {
  apiKey: string;
  userScope: TaskUserScope;
}

export interface RequestApiKeyCredentials {
  /** Key id; absent for user-created Cloud (UIAM) API keys, which are raw `essu_` secrets. */
  id?: string;
  api_key?: string;
}

const getCredentialsFromRequest = (request: KibanaRequest) => {
  const authorizationHeaderValue = request.headers.authorization;
  if (!authorizationHeaderValue || typeof authorizationHeaderValue !== 'string') {
    return null;
  }
  const [scheme] = authorizationHeaderValue.split(/\s+/);
  return authorizationHeaderValue.substring(scheme.length + 1);
};

/**
 * Splits the `base64(<id>:<secret>)` envelope that Elasticsearch API keys — and
 * UIAM-provisioned keys — are persisted in. This is the only place that decoding lives.
 *
 * For a value that is not in that shape (e.g. a raw `essu_…` secret) `secret` is absent and
 * `id` is meaningless, so every caller has to validate what it gets back before using it.
 */
export const decodeStoredApiKey = (storedApiKey: string): { id: string; secret?: string } => {
  const [id, secret] = Buffer.from(storedApiKey, 'base64').toString().split(':');

  return { id, secret };
};

/**
 * Normalizes a stored task `uiamApiKey` into the credential UIAM expects on the wire.
 *
 * Two writers persist this attribute in different shapes:
 * - the grant path (`EsAndUiamApiKeyStrategy.grantApiKeys`) stores the raw `essu_…` secret;
 * - the UIAM provisioning (convert) path stores `base64(<id>:<secret>)`, mirroring how ES API
 *   keys are encoded.
 *
 * Only the raw secret authenticates. Presenting the base64 envelope makes Elasticsearch parse it
 * as a native `id:api_key` pair and look the id up in its own key store, which fails with a
 * generic authentication error without the cloud realm — and therefore UIAM — ever being reached.
 * A value in neither shape is returned untouched, so behavior for it is unchanged.
 */
export const getUiamApiKeySecret = (storedUiamApiKey: string): string => {
  if (isUiamCredential(storedUiamApiKey)) {
    return storedUiamApiKey;
  }

  const { secret } = decodeStoredApiKey(storedUiamApiKey);

  return secret && isUiamCredential(secret) ? secret : storedUiamApiKey;
};

/**
 * Whether a stored `uiamApiKey` holds a UIAM credential, in either shape
 * {@link getUiamApiKeySecret} accepts.
 *
 * A value that was read from a saved object without being decrypted does not, and UIAM can never
 * revoke a key with it: revocation authenticates as the key being revoked.
 */
export const isUsableUiamApiKey = (storedUiamApiKey: string): boolean =>
  isUiamCredential(getUiamApiKeySecret(storedUiamApiKey));

/**
 * Extracts the UIAM key id from a stored `uiamApiKey`, the counterpart to
 * {@link getUiamApiKeySecret}.
 *
 * Only the `base64(<id>:<secret>)` shape carries an id. User-created Cloud keys are stored as
 * the raw `essu_…` secret and have no id, so `undefined` for them is the correct answer rather
 * than a gap: nothing in Kibana owns — or may invalidate — those keys.
 */
export const getUiamApiKeyId = (storedUiamApiKey?: string | null): string | undefined => {
  if (!storedUiamApiKey || isUiamCredential(storedUiamApiKey)) {
    return undefined;
  }

  const { id, secret } = decodeStoredApiKey(storedUiamApiKey);

  return id && secret && isUiamCredential(secret) ? id : undefined;
};

export const isRequestApiKeyType = (user: AuthenticatedUser | null) => {
  return user?.authentication_type === 'api_key';
};

/**
 * Whether the request's `Authorization` header uses the `ApiKey` scheme (an Elasticsearch or UIAM
 * API key), matched case-insensitively.
 */
export const hasApiKeyAuthorizationScheme = (request: KibanaRequest): boolean =>
  HTTPAuthorizationHeader.parseFromRequest(request)?.scheme.toLowerCase() === 'apikey';

/**
 * Whether the request carries an API key. A real request answers through the user Core
 * authenticated, so an `ApiKey` header on a route that did not authenticate it does not count
 * and is not reused. A fake request never met the authenticator and its enriched user (if any)
 * names who it acts for, not how it authenticates, so its `Authorization` scheme is the only
 * signal: a fake request can carry a bearer token or basic credentials, which Elasticsearch can
 * grant an API key from but not clone.
 */
export const hasApiKey = (user: AuthenticatedUser | null, request: KibanaRequest): boolean =>
  request.isFakeRequest ? hasApiKeyAuthorizationScheme(request) : isRequestApiKeyType(user);

export const requestHasApiKey = (security: SecurityServiceStart, request: KibanaRequest) => {
  const user = security.authc.getCurrentUser(request);
  return hasApiKey(user, request);
};

export const getApiKeyFromRequest = (request: KibanaRequest): RequestApiKeyCredentials | null => {
  const credentials = getCredentialsFromRequest(request);
  if (credentials) {
    // A user-created Cloud API key (obtained from the Elastic Cloud UI) is a raw `essu_`
    // secret with no key id and no base64 encoding, unlike framework-granted UIAM keys
    // and Elasticsearch API keys, which are encoded as `base64(id:key)`.
    if (isUiamCredential(credentials)) {
      return { api_key: credentials };
    }

    const { id, secret } = decodeStoredApiKey(credentials);

    return {
      id,
      api_key: secret,
    };
  }
  return null;
};

/**
 * A request's API key is cloned when the caller asks for it, or when the request is a fake one:
 * the key on a fake request is typically owned by another task and invalidated with it, so it
 * must not be reused as-is. A request without an API key is never cloned; it is granted from.
 */
export const shouldCloneApiKeyFromRequest = (
  security: SecurityServiceStart,
  request: KibanaRequest,
  options?: GrantApiKeysOpts,
  user: AuthenticatedUser | null = security.authc.getCurrentUser(request)
) => {
  return hasApiKey(user, request) && (options?.cloneApiKey === true || request.isFakeRequest);
};

const grantApiKeysForTaskTypes = async ({
  taskInstances,
  user,
  createKey,
  onApiKeyCreated,
}: {
  taskInstances: TaskInstance[];
  user: AuthenticatedUser | null;
  createKey: (params: { name: string }) => Promise<{ id: string; api_key: string } | null>;
  onApiKeyCreated?: GrantApiKeysOpts['onApiKeyCreated'];
}) => {
  const taskTypes = [...new Set(taskInstances.map((task) => task.taskType))];
  const apiKeyByTaskTypeMap = new Map<string, EncodedApiKeyResult>();

  for (const taskType of taskTypes) {
    const apiKeyNamePrefix = `TaskManager: ${taskType}`;
    const apiKeyName = user ? `${apiKeyNamePrefix} - ${user.username}` : apiKeyNamePrefix;
    const apiKeyCreateResult = await createKey({
      name: truncate(apiKeyName, { length: 256 }),
    });

    if (!apiKeyCreateResult) {
      throw Error('Could not create API key.');
    }

    const { id, api_key: apiKey } = apiKeyCreateResult;
    onApiKeyCreated?.({ apiKeyId: id });

    apiKeyByTaskTypeMap.set(taskType, {
      apiKey: Buffer.from(`${id}:${apiKey}`).toString('base64'),
      apiKeyId: apiKeyCreateResult.id,
    });
  }

  const apiKeyByTaskIdMap = new Map<string, EncodedApiKeyResult>();

  taskInstances.forEach((task) => {
    const encodedApiKeyResult = apiKeyByTaskTypeMap.get(task.taskType);
    if (encodedApiKeyResult) {
      apiKeyByTaskIdMap.set(task.id!, encodedApiKeyResult);
    }
  });

  return apiKeyByTaskIdMap;
};

export const createApiKey = async (
  taskInstances: TaskInstance[],
  request: KibanaRequest,
  security: SecurityServiceStart,
  options?: GrantApiKeysOpts,
  preResolved?: {
    user: AuthenticatedUser | null;
    apiKeyCreatedByUser: boolean;
  }
) => {
  if (!(await security.authc.apiKeys.areAPIKeysEnabled())) {
    throw Error('API keys are not enabled, cannot create API key.');
  }

  const user = preResolved?.user ?? security.authc.getCurrentUser(request);
  const apiKeyCreatedByUser = preResolved?.apiKeyCreatedByUser ?? hasApiKey(user, request);

  const apiKeyByTaskIdMap = new Map<string, EncodedApiKeyResult>();
  const cloneApiKey = shouldCloneApiKeyFromRequest(security, request, options, user);
  const refreshOptions = options?.refreshApiKey === false ? { refresh: false } : {};

  if (cloneApiKey) {
    return grantApiKeysForTaskTypes({
      taskInstances,
      user,
      onApiKeyCreated: options?.onApiKeyCreated,
      createKey: ({ name }) =>
        security.authc.apiKeys.cloneAsInternalUser(request, {
          name,
          metadata: { managed: true },
          ...refreshOptions,
        }),
    });
  }

  // The user passed in their own API key, so reuse it directly (a fake request carrying an API
  // key always clones above).
  if (apiKeyCreatedByUser) {
    const apiKeyCreateResult = getApiKeyFromRequest(request);

    if (!apiKeyCreateResult) {
      throw Error('Could not extract API key from user request header.');
    }

    const { id, api_key: apiKey } = apiKeyCreateResult;

    // A raw user-created Cloud (UIAM) API key has no key id and no Elasticsearch counterpart,
    // so it cannot be persisted as an ES API key. In serverless deployments
    // `EsAndUiamApiKeyStrategy` persists it UIAM-only before reaching this path.
    if (!id) {
      throw Error(
        'Cannot use a user-provided Cloud (UIAM) API key to schedule tasks in this environment; an Elasticsearch API key is required.'
      );
    }

    taskInstances.forEach((task) => {
      apiKeyByTaskIdMap.set(task.id!, {
        apiKey: Buffer.from(`${id}:${apiKey}`).toString('base64'),
        apiKeyId: id,
      });
    });

    return apiKeyByTaskIdMap;
  }
  // The request carries no API key (a session, basic, or service account credential, on a real
  // or a fake request), so grant one key per task type (due to naming requirements) from that
  // credential.
  return grantApiKeysForTaskTypes({
    taskInstances,
    user,
    onApiKeyCreated: options?.onApiKeyCreated,
    createKey: async ({ name }) =>
      security.authc.apiKeys.grantAsInternalUser(
        request,
        {
          name,
          role_descriptors: {},
          metadata: { managed: true },
        },
        refreshOptions
      ),
  });
};

export const getApiKeyAndUserScope = async (
  taskInstances: TaskInstance[],
  request: KibanaRequest,
  security: SecurityServiceStart,
  options?: GrantApiKeysOpts
): Promise<Map<string, ApiKeyAndUserScope>> => {
  const user = security.authc.getCurrentUser(request);
  const cloneApiKey = shouldCloneApiKeyFromRequest(security, request, options, user);
  // When cloning, the resulting key is owned by Task Manager (not the caller), so it must not be
  // treated as user-created and must be invalidated on task removal.
  const apiKeyCreatedByUser = hasApiKey(user, request) && !cloneApiKey;

  const apiKeyByTaskIdMap = await createApiKey(taskInstances, request, security, options, {
    user,
    apiKeyCreatedByUser,
  });

  const apiKeyAndUserScopeByTaskId = new Map<string, ApiKeyAndUserScope>();

  taskInstances.forEach((task) => {
    const encodedApiKeyResult = apiKeyByTaskIdMap.get(task.id!);
    if (encodedApiKeyResult) {
      apiKeyAndUserScopeByTaskId.set(task.id!, {
        apiKey: encodedApiKeyResult.apiKey,
        userScope: {
          apiKeyId: encodedApiKeyResult.apiKeyId,
          spaceId: request.spaceId,
          // Set apiKeyCreatedByUser to true if the request includes its own API key, since we do
          // not want to invalidate a specific API key that was not created by the task manager.
          // Cloned and granted keys are owned by Task Manager and invalidated on task removal.
          apiKeyCreatedByUser,
          userProfileId: user?.profile_uid,
          userName: user?.username,
        },
      });
    }
  });

  return apiKeyAndUserScopeByTaskId;
};
