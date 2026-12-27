/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { findRunAsMode, getRunAsServiceAccountId } from '../definition/run_as';

export const runAsOwnerSchema = lazySchema(() =>
  z.object({
    profile_uid: z.string().min(1).optional(),
    username: z.string().min(1),
    realm: z.string().min(1),
  })
);

export type RunAsOwner = z.infer<typeof runAsOwnerSchema>;

export type RunAsPermissionReason =
  | 'not_owner'
  | 'owner_has_no_profile'
  | 'missing_workflow_uid'
  | 'has_schedule'
  | 'has_event_trigger'
  | 'has_alert_action'
  | 'needs_bind_permission'
  | 'needs_unbind_permission';

type RunAsPermission = { allowed: true } | { allowed: false; reason?: RunAsPermissionReason };

export interface RunAsPermissions {
  owner: RunAsPermission;
  initiator: RunAsPermission;
  service_account: RunAsPermission;
}

/** A profile mismatch is definitive, even when the same username and realm were reused. */
export const isOwner = (owner?: RunAsOwner, caller?: RunAsOwner): boolean => {
  if (!owner || !caller) return false;
  if (owner.profile_uid && caller.profile_uid) return owner.profile_uid === caller.profile_uid;
  return Boolean(
    owner.username &&
    owner.realm &&
    owner.username === caller.username &&
    owner.realm === caller.realm
  );
};

interface RunAsSubject {
  workflowUid?: string;
  owner_id?: string;
  run_as_owner?: RunAsOwner;
  definition?: {
    settings?: { run_as?: string } | null;
    triggers?: ReadonlyArray<{ type: string }>;
  } | null;
}

const canClaimLegacyOwner = (workflow: RunAsSubject): boolean =>
  !workflow.run_as_owner &&
  Boolean(workflow.owner_id) &&
  !findRunAsMode(workflow.definition?.settings?.run_as ?? '');

const initiatorRestriction = (
  definition: RunAsSubject['definition']
): RunAsPermissionReason | undefined => {
  const triggers = definition?.triggers ?? [];
  if (triggers.some(({ type }) => type === 'scheduled')) return 'has_schedule';
  if (triggers.some(({ type }) => type === 'alert')) return 'has_alert_action';
  // Registered event types have arbitrary IDs. A form has its own run identity.
  if (triggers.some(({ type }) => type !== 'manual' && type !== 'form')) return 'has_event_trigger';
};

/** Determines which destinations the caller can save from the persisted mode. */
export const getRunAsPermissions = ({
  workflow,
  caller,
  canEdit,
  canBind,
}: {
  workflow: RunAsSubject;
  caller?: RunAsOwner;
  canEdit: boolean;
  canBind: boolean;
}): RunAsPermissions => {
  const { run_as_owner: creator, owner_id: legacyOwnerId } = workflow;
  let owner: RunAsPermission;
  if (creator?.profile_uid) {
    if (!isOwner(creator, caller)) {
      owner = { allowed: false, reason: 'not_owner' };
    } else if (!workflow.workflowUid) {
      owner = { allowed: false, reason: 'missing_workflow_uid' };
    } else if (!canBind && getRunAsServiceAccountId(workflow.definition?.settings)) {
      // Security requires the bind privilege for removal until it supports scoped unbinding.
      owner = { allowed: false, reason: 'needs_unbind_permission' };
    } else {
      owner = { allowed: canEdit };
    }
  } else if (canClaimLegacyOwner(workflow)) {
    if (!caller?.profile_uid || caller.profile_uid !== legacyOwnerId) {
      owner = { allowed: false, reason: 'not_owner' };
    } else if (!workflow.workflowUid) {
      owner = { allowed: false, reason: 'missing_workflow_uid' };
    } else if (!canBind && getRunAsServiceAccountId(workflow.definition?.settings)) {
      owner = { allowed: false, reason: 'needs_unbind_permission' };
    } else {
      owner = { allowed: canEdit };
    }
  } else {
    owner = { allowed: false, reason: 'owner_has_no_profile' };
  }
  const restriction = owner.allowed && initiatorRestriction(workflow.definition);
  return {
    owner,
    initiator: restriction ? { allowed: false, reason: restriction } : owner,
    service_account: canBind
      ? { allowed: canEdit }
      : { allowed: false, reason: 'needs_bind_permission' },
  };
};
