/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { CoreStart, KibanaRequest } from '@kbn/core/server';
import { WorkflowsManagementApiActions } from '../../common/privileges';
import type { RunAsOwner } from '../../common/run_as_permissions';

export const OWNER_CREDENTIAL_TYPE = 'workflow:owner-identity';

export type OwnerCredentialParams = Readonly<{
  workflowUid: string;
  activationId: string;
  spaceId: string;
  owner: RunAsOwner & { profile_uid: string };
}>;

export type OwnerCredentialExpectation = Readonly<{
  params: OwnerCredentialParams;
}>;

export interface OwnerProfilePrivilegeChecker {
  actions: {
    api: {
      get: (action: string) => string;
    };
  };
  checkUserProfilesPrivileges: (uids: Set<string>) => {
    atSpace: (
      spaceId: string,
      privileges: { kibana: string[] }
    ) => Promise<{
      hasPrivilegeUids: string[];
      errors?: { count: number; details?: Record<string, { type: string; reason: string }> };
    }>;
  };
}

export interface OwnerCredentialStoreReader {
  withRequest: <T>(
    id: string,
    expectation: OwnerCredentialExpectation,
    callback: (request: KibanaRequest) => Promise<T>
  ) => Promise<T>;
}

export type OwnerCredentialFailure =
  | { status: 'needs_repair' }
  | { status: 'access_denied' }
  | { status: 'unavailable' };

export type OwnerCredentialStatusResult = { status: 'valid' } | OwnerCredentialFailure;

export type OwnerCredentialCheckResult =
  | { status: 'valid'; request: KibanaRequest }
  | OwnerCredentialFailure;

export type OwnerCredentialWithRequestResult<T> =
  | { status: 'valid'; value: T }
  | OwnerCredentialFailure;

/** Builds the deterministic owner-local execution-credential ID for a workflow owner activation. */
export const getOwnerCredentialId = ({
  workflowUid,
  activationId,
}: Pick<OwnerCredentialParams, 'workflowUid' | 'activationId'>): string =>
  `${workflowUid}:${activationId}`;

/** Build the same expectation for storage and retrieval, without copying any extra fields. */
export const getOwnerCredentialParams = (
  {
    workflowUid,
    run_as_activation_id: activationId,
    run_as_owner: owner,
  }: {
    workflowUid?: string;
    run_as_activation_id?: string;
    run_as_owner?: RunAsOwner;
  },
  spaceId: string
): OwnerCredentialParams | undefined => {
  if (
    !workflowUid ||
    !activationId ||
    !spaceId ||
    !owner?.profile_uid ||
    !owner.username ||
    !owner.realm
  ) {
    return undefined;
  }
  return {
    workflowUid,
    activationId,
    spaceId,
    owner: {
      profile_uid: owner.profile_uid,
      username: owner.username,
      realm: owner.realm,
    },
  };
};

export type OwnerProfileAccess = {
  allowed: ReadonlySet<string>;
  unavailable: ReadonlySet<string>;
} | null;

/** Check profiles in one batch, distinguishing per-UID errors from a failed space-wide check. */
export const checkOwnerProfilesExecuteAccess = async (
  deps: {
    authz?: OwnerProfilePrivilegeChecker;
    userProfile: Pick<CoreStart['userProfile'], 'bulkGet'>;
    onError?: (error: Error) => void;
  },
  spaceId: string,
  uids: Set<string>
): Promise<OwnerProfileAccess> => {
  const { authz, userProfile } = deps;
  if (!authz) return null;
  try {
    const [profiles, result] = await Promise.all([
      userProfile.bulkGet({ uids }),
      authz.checkUserProfilesPrivileges(uids).atSpace(spaceId, {
        kibana: [authz.actions.api.get(WorkflowsManagementApiActions.execute)],
      }),
    ]);
    const failedUids = Object.keys(result.errors?.details ?? {});
    if (
      failedUids.length !== (result.errors?.count ?? 0) ||
      failedUids.some((uid) => !uids.has(uid))
    ) {
      return null;
    }
    const unavailable = new Set(failedUids);
    const granted = new Set(result.hasPrivilegeUids);
    const allowed = new Set(
      profiles
        .filter(({ uid, enabled }) => enabled && granted.has(uid) && !unavailable.has(uid))
        .map(({ uid }) => uid)
    );
    return { allowed, unavailable };
  } catch (error) {
    if (error instanceof Error) deps.onError?.(error);
    return null;
  }
};

/** Authenticates an owner credential fake request against Elasticsearch and verifies its identity. */
export const authenticateOwnerCredentialRequest = async (
  request: KibanaRequest,
  params: OwnerCredentialParams,
  elasticsearch: CoreStart['elasticsearch'],
  options?: Pick<VerifyStoredOwnerCredentialDeps, 'signal' | 'onError'>
): Promise<OwnerCredentialCheckResult> => {
  if (request.spaceId !== params.spaceId) return { status: 'unavailable' };
  try {
    const { security } = elasticsearch.client.asScoped(request).asCurrentUser;
    const user = options?.signal
      ? await security.authenticate({}, { signal: options.signal })
      : await security.authenticate();
    if (user.enabled === false) return { status: 'access_denied' };
    if (user.username !== params.owner.username) return { status: 'unavailable' };
    return { status: 'valid', request };
  } catch (error) {
    const err = error as { statusCode?: number; meta?: { statusCode?: number } } | undefined;
    const statusCode = err?.statusCode ?? err?.meta?.statusCode;
    if (statusCode === 401) return { status: 'needs_repair' };
    if (statusCode === 403) return { status: 'access_denied' };
    if (error instanceof Error) options?.onError?.(error);
    return { status: 'unavailable' };
  }
};

export interface VerifyStoredOwnerCredentialDeps {
  signal?: AbortSignal;
  onError?: (error: Error) => void;
  credentials?: OwnerCredentialStoreReader;
  elasticsearch: CoreStart['elasticsearch'];
  isNotFoundError: (error: Error) => boolean;
  isDecryptionError?: (error: Error) => boolean;
}

/**
 * Fetches and authenticates the stored owner execution credential inside a scoped `withRequest`
 * callback, invoking `callback(request)` only when the credential is valid.
 */
export const withVerifiedOwnerCredential = async <T>(
  params: OwnerCredentialParams,
  deps: VerifyStoredOwnerCredentialDeps,
  callback: (request: KibanaRequest) => Promise<T>
): Promise<OwnerCredentialWithRequestResult<T>> => {
  if (!deps.credentials) return { status: 'unavailable' };
  let hasCallbackError = false;
  let callbackError: unknown;
  try {
    return await deps.credentials.withRequest(
      getOwnerCredentialId(params),
      { params },
      async (request) => {
        const verified = await authenticateOwnerCredentialRequest(
          request,
          params,
          deps.elasticsearch,
          deps
        );
        if (verified.status !== 'valid') return verified;
        try {
          return { status: 'valid' as const, value: await callback(request) };
        } catch (error) {
          hasCallbackError = true;
          callbackError = error;
          throw error;
        }
      }
    );
  } catch (error) {
    if (hasCallbackError) throw callbackError;
    // Only missing credentials or matched undecryptable credentials are repairable;
    // metadata mismatches and outages remain unavailable.
    if (
      error instanceof Error &&
      (deps.isNotFoundError(error) || deps.isDecryptionError?.(error))
    ) {
      return { status: 'needs_repair' };
    }
    if (error instanceof Error) deps.onError?.(error);
    return { status: 'unavailable' };
  }
};

/** Verifies the stored owner execution credential without letting its fake request escape. */
export const verifyStoredOwnerCredential = async (
  params: OwnerCredentialParams,
  deps: VerifyStoredOwnerCredentialDeps
): Promise<OwnerCredentialStatusResult> => {
  const result = await withVerifiedOwnerCredential(params, deps, async () => undefined);
  return result.status === 'valid' ? { status: 'valid' } : result;
};
