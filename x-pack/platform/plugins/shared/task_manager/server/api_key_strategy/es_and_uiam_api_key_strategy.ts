/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AuthenticatedUser,
  Logger,
  SecurityServiceStart,
  KibanaRequest,
  SavedObjectsClientContract,
} from '@kbn/core/server';
import { HTTPAuthorizationHeader, isUiamCredential } from '@kbn/core-security-server';
import { truncate } from 'lodash';
import { ApiKeyType } from '../config';
import type { ConcreteTaskInstance, TaskInstance } from '../task';
import {
  createApiKey,
  getApiKeyFromRequest,
  getUiamApiKeySecret,
  hasApiKey,
  isUsableUiamApiKey,
  shouldCloneApiKeyFromRequest,
} from '../lib/api_key_utils';
import type {
  ApiKeyInvalidationSource,
  ApiKeySOFields,
  ApiKeyStrategy,
  GetApiKeyForFakeRequestOpts,
  GrantApiKeysOpts,
  InvalidationTarget,
} from './api_key_strategy';
import { markApiKeysForInvalidation, recordTaskRunCredentialUsage } from './api_key_strategy';
import {
  UIAM_LOGS_CREDENTIALS_TAGS,
  UIAM_LOGS_GRANT_TAGS,
  UIAM_LOGS_INVALIDATE_TAGS,
  UIAM_LOGS_USAGE_TAGS,
} from '../constants';
import { taskManagerUiamTelemetry } from '../otel/uiam_telemetry';

interface UiamApiKeyResult {
  apiKey: string;
  apiKeyId: string;
}

export class EsAndUiamApiKeyStrategy implements ApiKeyStrategy {
  public readonly shouldGrantUiam = true;
  public readonly typeToUse: ApiKeyType;
  private readonly security: SecurityServiceStart;
  private readonly logger: Logger;

  constructor(apiKeyType: ApiKeyType, security: SecurityServiceStart, logger: Logger) {
    this.typeToUse = apiKeyType;
    this.security = security;
    this.logger = logger;
  }

  async grantApiKeys(
    taskInstances: TaskInstance[],
    request: KibanaRequest,
    security: SecurityServiceStart,
    opts?: GrantApiKeysOpts
  ): Promise<Map<string, ApiKeySOFields>> {
    // Resolve identity once and thread it through every consumer below.
    // `apiKeyCreatedByUser` is derived from whether the incoming request is
    // authenticated with an API key (ES or UIAM). It is stored on `userScope`
    // and is used by `getApiKeyIdsForInvalidation` to short-circuit invalidation
    // of BOTH the ES and UIAM keys associated with this task.
    //
    // Invariant: when this flag is true, the same flag must govern invalidation
    // for every credential (ES and UIAM) that this strategy persists on the task.
    // This holds for each path below. A cloned UIAM request and a UIAM service
    // account both get a single fresh UIAM key (flag false). A raw
    // user-created Cloud key is reused as-is (flag true). The ES path either
    // reuses the caller's key pair or grants both keys anew. If future changes
    // allow the ES and UIAM credentials to have different ownership (e.g., mint
    // a new UIAM key while reusing a caller-supplied ES key), this invariant
    // breaks and both fields must become independent flags on `userScope` (e.g.,
    // `esApiKeyCreatedByUser` / `uiamApiKeyCreatedByUser`) with matching
    // per-credential checks in `getApiKeyIdsForInvalidation`.
    const user = security.authc.getCurrentUser(request);
    const cloneApiKey = shouldCloneApiKeyFromRequest(security, request, opts, user);
    // When cloning, both the ES and UIAM credentials are freshly minted/Task-Manager-owned, so
    // apiKeyCreatedByUser must be false (the caller's transient key is not reused).
    const apiKeyCreatedByUser = hasApiKey(user, request) && !cloneApiKey;

    // UIAM's authoritative verdict on whether the request's API key is an external
    // (user-created Cloud) key, reported by the UIAM authentication provider on the current
    // user. `internal === false` is the only trustworthy "external" signal: the flag is absent
    // for session tokens and for fake requests, both of which keep the internal-key treatment
    // (fail closed). Persisted on `userScope` so task runs can withhold the UIAM shared
    // secret, which UIAM rejects for external keys.
    const uiamApiKeyExternal = user?.api_key?.internal === false ? true : undefined;

    // Shared shape for the saved-object `userScope`, kept in one place so the
    // clone-UIAM and ES paths below cannot drift apart.
    const toUserScope = (apiKeyId: string, uiamApiKeyId?: string) => ({
      apiKeyId,
      ...(uiamApiKeyId ? { uiamApiKeyId } : {}),
      spaceId: request.spaceId,
      apiKeyCreatedByUser,
      ...(apiKeyCreatedByUser && uiamApiKeyExternal ? { uiamApiKeyExternal } : {}),
      userProfileId: user?.profile_uid,
      userName: user?.username,
    });

    const authorizationHeader = HTTPAuthorizationHeader.parseFromRequest(request);
    const isUiamRequest = !!authorizationHeader && isUiamCredential(authorizationHeader);

    // A UIAM credential that must not be reused as-is gets a single freshly copied UIAM key
    // and skips the ES path: `cloneAsInternalUser` rejects raw `essu_` credentials. The copy
    // keeps the creator of a UIAM API key, where a grant from it would belong to the key. That
    // is every clone, and every fake request. A fake request's key belongs to another task, and a
    // fake request's bearer token has no principal (unless the service accounts backend minted
    // it), so a UIAM service-account token on one (e.g. the Actions inbound events route
    // scheduling on behalf of Relay) cannot be told apart from a session token, and the ES grant
    // fails for the former. Until all fake requests carry a principal, the UIAM copy is the only
    // one that works for every `essu_` bearer. Real non-clone requests keep the existing ES
    // (+ UIAM) behavior.
    const mintsFreshUiamKey = isUiamRequest && (cloneApiKey || request.isFakeRequest);

    // A UIAM service account takes the same branch, cloned or not: Elasticsearch cannot grant a
    // key for it, so the UIAM key is its only credential.
    const principal = security.authc.getPrincipal(request);
    const isUiamServiceAccount =
      principal?.type === 'service_account' && principal.variant === 'uiam';

    const uiamOnlyRequest = (mintsFreshUiamKey || isUiamServiceAccount) && opts?.onEsKey !== true;

    if (uiamOnlyRequest) {
      // The UIAM key is the only credential the task gets on this branch, so a refused copy
      // must surface its own error to the caller rather than the generic one below: UIAM's
      // error, or the server error `grantOrClone` throws when UIAM refuses to clone with a 401,
      // 403 or 404.
      const uiamOnlyKeys = await this.grantUiamApiKeys(
        taskInstances,
        request,
        user,
        apiKeyCreatedByUser,
        isUiamRequest,
        opts?.onApiKeyCreated,
        true
      );

      const uiamOnlyResult = new Map<string, ApiKeySOFields>();
      taskInstances.forEach((task) => {
        const uiamKey = uiamOnlyKeys.get(task.id!);
        // Fail loud, matching the ES path (`createApiKey` throws). A missing key here
        // would otherwise schedule a task that can never authenticate at run time.
        if (!uiamKey) {
          throw new Error(`Failed to create UIAM API key for task "${task.id}"`);
        }
        uiamOnlyResult.set(task.id!, {
          uiamApiKey: uiamKey.apiKey,
          userScope: toUserScope(uiamKey.apiKeyId, uiamKey.apiKeyId),
        });
      });

      return uiamOnlyResult;
    }

    // A raw `essu_` credential on a non-clone request is a user-created Cloud API key
    // (obtained from the Elastic Cloud UI). It carries no key id and has no Elasticsearch
    // counterpart, so persist it as-is (UIAM-only) and leave lifecycle management (rotation,
    // deletion) to the user — `apiKeyCreatedByUser: true` already short-circuits
    // `getApiKeyIdsForInvalidation` for both credentials.
    if (isUiamRequest && apiKeyCreatedByUser && opts?.onEsKey !== true) {
      const credentials = getApiKeyFromRequest(request);
      if (!credentials?.api_key) {
        throw new Error('Could not extract API key from user request header.');
      }

      const userUiamResult = new Map<string, ApiKeySOFields>();
      taskInstances.forEach((task) => {
        userUiamResult.set(task.id!, {
          uiamApiKey: credentials.api_key,
          // User-created keys carry no key id. An empty `apiKeyId` satisfies the task SO
          // schema (required across all model versions), and invalidation is skipped
          // entirely for user-created keys. `uiamApiKeyExternal` (from
          // `toUserScope`) carries UIAM's verdict for the run-time credential treatment.
          userScope: toUserScope(''),
        });
      });

      return userUiamResult;
    }

    const esKeys = await createApiKey(taskInstances, request, security, opts, {
      user,
      apiKeyCreatedByUser,
    });
    const uiamKeys =
      opts?.onEsKey === true
        ? new Map<string, UiamApiKeyResult>()
        : await this.grantUiamApiKeys(
            taskInstances,
            request,
            user,
            apiKeyCreatedByUser,
            isUiamRequest,
            opts?.onApiKeyCreated
          );

    const result = new Map<string, ApiKeySOFields>();
    taskInstances.forEach((task) => {
      const esKey = esKeys.get(task.id!);
      if (esKey) {
        const uiamKey = uiamKeys.get(task.id!);
        result.set(task.id!, {
          apiKey: esKey.apiKey,
          ...(uiamKey ? { uiamApiKey: uiamKey.apiKey } : {}),
          userScope: toUserScope(esKey.apiKeyId, uiamKey?.apiKeyId),
        });
      }
    });

    return result;
  }

  private async grantUiamApiKeys(
    taskInstances: TaskInstance[],
    request: KibanaRequest,
    user: AuthenticatedUser | null,
    apiKeyCreatedByUser: boolean,
    isUiamRequest: boolean,
    onApiKeyCreated?: GrantApiKeysOpts['onApiKeyCreated'],
    required = false
  ): Promise<Map<string, UiamApiKeyResult>> {
    const uiam = this.security.authc.apiKeys.uiam;
    const uiamKeyByTaskIdMap = new Map<string, UiamApiKeyResult>();

    if (!uiam) {
      if (required) {
        throw new Error('Failed to create UIAM API key for task: UIAM is not enabled');
      }
      return uiamKeyByTaskIdMap;
    }

    if (apiKeyCreatedByUser) {
      const apiKeyResult = getApiKeyFromRequest(request);
      // Raw user-created UIAM keys (no id) are persisted UIAM-only in `grantApiKeys` and
      // never reach this path; here only `base64(id:key)`-encoded UIAM credentials qualify.
      const { id, api_key: apiKey } = apiKeyResult ?? {};
      if (id && apiKey && isUiamCredential(apiKey)) {
        taskInstances.forEach((task) => {
          uiamKeyByTaskIdMap.set(task.id!, {
            apiKey,
            apiKeyId: id,
          });
        });
      }
      return uiamKeyByTaskIdMap;
    }

    if (!isUiamRequest) {
      if (required) {
        throw new Error(
          'Failed to create UIAM API key for task: Invalid or missing UIAM credentials'
        );
      }
      this.logger.debug(
        'Request credential is not UIAM-compatible, skipping UIAM API key grant. Only ES API keys will be used.',
        { tags: UIAM_LOGS_CREDENTIALS_TAGS }
      );
      return uiamKeyByTaskIdMap;
    }

    const taskTypes = [...new Set(taskInstances.map((task) => task.taskType))];
    const uiamKeyByTaskTypeMap = new Map<string, UiamApiKeyResult>();

    // While tasks still run with ES API keys (`typeToUse` is ES), grant failures are logged and
    // swallowed so tasks are scheduled with only an ES API key. Once tasks run with UIAM keys,
    // a task scheduled without one cannot authenticate the way its runs expect, so grant
    // failures surface to the caller instead of degrading silently. Keys granted before a
    // failure are reported through `onApiKeyCreated`, so the caller (task store) marks them
    // for invalidation when this throws. Callers pass `required` when the UIAM key is the task's
    // only credential, so the original error (a 4xx for a refused service account) propagates.
    const uiamKeyIsRequired = required || this.typeToUse === ApiKeyType.UIAM;

    for (const taskType of taskTypes) {
      const apiKeyNamePrefix = `TaskManager-UIAM: ${taskType}`;
      const apiKeyName = user ? `${apiKeyNamePrefix} - ${user.username}` : apiKeyNamePrefix;

      try {
        const uiamResult = await uiam.grantOrClone(request, {
          name: truncate(apiKeyName, { length: 256 }),
        });
        if (!uiamResult) {
          throw new Error(`Failed to create a Cloud API key for task type : ${taskType}`);
        }
        onApiKeyCreated?.({ apiKeyId: uiamResult.id, uiamApiKey: uiamResult.api_key });
        uiamKeyByTaskTypeMap.set(taskType, {
          apiKey: uiamResult.api_key,
          apiKeyId: uiamResult.id,
        });
      } catch (err) {
        const errorMessage = err instanceof Error ? err.message : String(err);
        this.logger.error(
          `Failed to create UIAM API key for task type: ${taskType}: ${errorMessage}`,
          { tags: UIAM_LOGS_GRANT_TAGS }
        );
        if (uiamKeyIsRequired) {
          throw err;
        }
      }
    }

    taskInstances.forEach((task) => {
      const uiamKeyResult = uiamKeyByTaskTypeMap.get(task.taskType);
      if (uiamKeyResult) {
        uiamKeyByTaskIdMap.set(task.id!, uiamKeyResult);
      }
    });

    return uiamKeyByTaskIdMap;
  }

  getApiKeyForFakeRequest(
    taskInstance: ConcreteTaskInstance,
    opts?: GetApiKeyForFakeRequestOpts
  ): string | undefined {
    const { userScope, apiKey, uiamApiKey } = taskInstance;
    const shouldRecord = opts?.recordTelemetry !== false;
    const record = shouldRecord ? recordTaskRunCredentialUsage(taskInstance) : () => {};

    if (this.typeToUse === ApiKeyType.UIAM) {
      if (uiamApiKey) {
        record('uiam_api_key', userScope?.apiKeyCreatedByUser ? 'user_created_key' : 'provisioned');
        return getUiamApiKeySecret(uiamApiKey);
      }

      // No UIAM key available even though the strategy is configured to use UIAM.
      // Fall back to the ES API key so the task can still run. Some deployments
      // legitimately cannot mint UIAM keys, so this fallback is expected in the
      // wild and is logged at debug level to avoid noise. Volume and reason are
      // tracked via the `kibana.task_manager.task_run.uiam_api_key_fallback.count`
      // OTel counter instead, which is broken down per project.
      // Mirrors the alerting rule loader behavior (see PR #264434).
      if (apiKey) {
        if (userScope?.apiKeyCreatedByUser) {
          record('es_api_key', 'user_created_key');
          if (shouldRecord) {
            taskManagerUiamTelemetry.recordUiamApiKeyFallback('user_created_key');
          }
          this.logger.debug(
            'UIAM API key is not provided to create a fake request, falling back to ES API key created by the user.',
            { tags: UIAM_LOGS_USAGE_TAGS }
          );
        } else {
          record('es_api_key', 'fallback_unexpected');
          if (shouldRecord) {
            taskManagerUiamTelemetry.recordUiamApiKeyFallback('unexpected');
          }
          this.logger.debug(
            'UIAM API key is not provided to create a fake request, falling back to regular API key.',
            { tags: UIAM_LOGS_USAGE_TAGS }
          );
        }
      } else {
        record('none', 'not_set');
      }
      return apiKey;
    }

    // A cloned UIAM request persists only a UIAM key (no ES `apiKey`) even when the
    // strategy's `typeToUse` is ES (`grant_uiam_api_keys=true` while `api_key_type`
    // defaults to `es`). Fall back to the UIAM key so the task can still authenticate
    // at run time instead of yielding an undefined credential.
    if (!apiKey && uiamApiKey) {
      record('uiam_api_key', userScope?.apiKeyCreatedByUser ? 'user_created_key' : 'provisioned');
      this.logger.debug(
        'ES API key is not provided to create a fake request, falling back to UIAM API key.',
        { tags: UIAM_LOGS_USAGE_TAGS }
      );
      return getUiamApiKeySecret(uiamApiKey);
    }

    if (apiKey) {
      record('es_api_key', 'config');
    } else {
      record('none', 'not_set');
    }
    return apiKey;
  }

  getApiKeyIdsForInvalidation(source: ApiKeyInvalidationSource): InvalidationTarget[] {
    const { userScope, uiamApiKey, apiKey } = source;
    // `apiKeyCreatedByUser` gates invalidation for BOTH the ES and UIAM keys.
    // See the invariant documented in `grantApiKeys`: both credentials are
    // currently persisted with the same ownership, so a single flag is
    // sufficient. Revisit if ES and UIAM credentials ever diverge in ownership.
    if (!userScope || userScope.apiKeyCreatedByUser) {
      return [];
    }

    const targets: InvalidationTarget[] = [];

    // Skip the ES invalidation target when no ES key material (`apiKey`) was persisted.
    // UIAM-only tasks have only a UIAM key; their `userScope.apiKeyId` actually holds the
    // UIAM key id (mirrored for the in-use guard query), so a bare `{ apiKeyId }` target
    // would be sent to ES-native invalidation, which cannot revoke a UIAM key. The UIAM
    // key is invalidated below via the `uiamApiKeyId` + `uiamApiKey` target.
    if (apiKey) {
      targets.push({ apiKeyId: userScope.apiKeyId });
    }

    if (userScope.uiamApiKeyId && uiamApiKey) {
      // A task whose keys could not be decrypted still carries the encrypted value. Queued as the
      // key, it could never be revoked, and it would fail the invalidation task on every run.
      if (isUsableUiamApiKey(uiamApiKey)) {
        targets.push({ apiKeyId: userScope.uiamApiKeyId, uiamApiKey });
      } else {
        this.logger.error(
          `UIAM API key "${userScope.uiamApiKeyId}" will not be invalidated because its stored value is not a UIAM credential.`,
          { tags: UIAM_LOGS_INVALIDATE_TAGS }
        );
      }
    }

    return targets;
  }

  async markForInvalidation(
    targets: InvalidationTarget[],
    logger: Logger,
    savedObjectsClient: SavedObjectsClientContract
  ): Promise<void> {
    return markApiKeysForInvalidation(targets, logger, savedObjectsClient);
  }
}
