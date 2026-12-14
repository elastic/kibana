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
  ownerType: typeof OWNER_CREDENTIAL_TYPE;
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
    ) => Promise<{ hasPrivilegeUids: string[]; errors?: { count: number } }>;
  };
}

export interface OwnerCredentialStoreReader {
  getFakeRequest: (id: string, expectation: OwnerCredentialExpectation) => Promise<KibanaRequest>;
}

export type OwnerCredentialCheckResult =
  | { status: 'valid'; request: KibanaRequest }
  | { status: 'needs_repair' }
  | { status: 'access_denied' }
  | { status: 'unavailable' };

/** Builds the deterministic execution-credential ID for a workflow owner activation. */
export const getOwnerCredentialId = ({
  workflowUid,
  activationId,
}: Pick<OwnerCredentialParams, 'workflowUid' | 'activationId'>): string =>
  `workflow:${workflowUid}:owner-identity:${activationId}`;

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

/** Checks which user profile UIDs are enabled and have workflow execute privileges in `spaceId`. */
export const checkOwnerProfilesExecuteAccess = async (
  deps: {
    authz?: OwnerProfilePrivilegeChecker;
    userProfile: Pick<CoreStart['userProfile'], 'bulkGet'>;
  },
  spaceId: string,
  uids: Set<string>
): Promise<Set<string> | null> => {
  const { authz, userProfile } = deps;
  if (!authz) return null;
  try {
    const [profiles, result] = await Promise.all([
      userProfile.bulkGet({ uids }),
      authz.checkUserProfilesPrivileges(uids).atSpace(spaceId, {
        kibana: [authz.actions.api.get(WorkflowsManagementApiActions.execute)],
      }),
    ]);
    if (result.errors?.count) return null;
    const allowed = new Set(result.hasPrivilegeUids);
    return new Set(
      profiles.filter(({ uid, enabled }) => enabled && allowed.has(uid)).map(({ uid }) => uid)
    );
  } catch {
    return null;
  }
};

/** Authenticates an owner credential fake request against Elasticsearch and verifies its identity. */
export const authenticateOwnerCredentialRequest = async (
  request: KibanaRequest,
  params: OwnerCredentialParams,
  elasticsearch: CoreStart['elasticsearch']
): Promise<OwnerCredentialCheckResult> => {
  if (request.spaceId !== params.spaceId) return { status: 'unavailable' };
  try {
    const user = await elasticsearch.client.asScoped(request).asCurrentUser.security.authenticate();
    if (user.enabled === false) return { status: 'access_denied' };
    if (user.username !== params.owner.username) return { status: 'unavailable' };
    return { status: 'valid', request };
  } catch (error) {
    const statusCode = (error as { statusCode?: number } | undefined)?.statusCode;
    if (statusCode === 401) return { status: 'needs_repair' };
    if (statusCode === 403) return { status: 'access_denied' };
    return { status: 'unavailable' };
  }
};

/** Fetches the stored owner execution credential as a fake request and authenticates it. */
export const verifyStoredOwnerCredential = async (
  params: OwnerCredentialParams,
  deps: {
    credentials?: OwnerCredentialStoreReader;
    elasticsearch: CoreStart['elasticsearch'];
    isNotFoundError: (error: Error) => boolean;
  }
): Promise<OwnerCredentialCheckResult> => {
  if (!deps.credentials) return { status: 'unavailable' };
  let request: KibanaRequest;
  try {
    request = await deps.credentials.getFakeRequest(getOwnerCredentialId(params), {
      ownerType: OWNER_CREDENTIAL_TYPE,
      params,
    });
  } catch (error) {
    // Task Manager can also refuse mismatched metadata. Only a missing credential proves absence.
    if (error instanceof Error && deps.isNotFoundError(error)) return { status: 'needs_repair' };
    return { status: 'unavailable' };
  }
  return authenticateOwnerCredentialRequest(request, params, deps.elasticsearch);
};
