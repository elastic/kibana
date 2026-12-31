/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  getOwnerCredentialParams,
  type OwnerCredentialParams,
  type OwnerProfileAccess,
} from './owner_credential';
import { getWorkflowPermissions, type WorkflowAccessSubject } from '../../common/access_control';
import type { EsWorkflow, EsWorkflowExecution } from '../../types/v1';
import { GLOBAL_WORKFLOW_SPACE_ID } from '../constants';

type ActivationSource = Pick<
  EsWorkflow,
  'managed' | 'workflowUid' | 'owner_id' | 'run_as_owner' | 'run_as_activation_id'
> & { spaceId?: string };

/** Resolve the stored binding independently of draft validity, enablement and soft deletion. */
export const resolveOwnerActivation = (
  workflow: ActivationSource
): OwnerCredentialParams | undefined => {
  const { spaceId, managed, owner_id: ownerId } = workflow;
  if (!spaceId || spaceId === GLOBAL_WORKFLOW_SPACE_ID || managed) return;
  const params = getOwnerCredentialParams(workflow, spaceId);
  return params?.owner.profile_uid === ownerId ? params : undefined;
};

/** A queued or paused execution must still refer to the exact activation it started with. */
export const matchesOwnerActivation = (
  { workflowUid, activationId, owner, spaceId }: OwnerCredentialParams,
  execution: Pick<EsWorkflowExecution, 'spaceId' | 'workflowUid' | 'effectiveIdentity'>
): boolean => {
  const { effectiveIdentity: identity } = execution;
  return (
    execution.spaceId === spaceId &&
    execution.workflowUid === workflowUid &&
    identity?.type === 'user' &&
    identity.mode === 'owner' &&
    identity.activationId === activationId &&
    identity.profileUid === owner.profile_uid &&
    identity.username === owner.username &&
    identity.realm === owner.realm
  );
};

/** Combine workflow access with the result of a single or batched live profile check. */
export const checkOwnerExecuteAccess = (
  workflow: WorkflowAccessSubject,
  { owner }: OwnerCredentialParams,
  profiles: OwnerProfileAccess
): 'valid' | 'access_denied' | 'unavailable' => {
  const uid = owner.profile_uid;
  if (!getWorkflowPermissions(workflow, uid).execute) return 'access_denied';
  if (!profiles || profiles.unavailable.has(uid)) return 'unavailable';
  return profiles.allowed.has(uid) ? 'valid' : 'access_denied';
};
