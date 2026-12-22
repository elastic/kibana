/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { lazySchema, z } from '@kbn/zod/v4';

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
  | 'has_schedule'
  | 'has_event_trigger'
  | 'has_alert_action'
  | 'needs_bind_permission';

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
  run_as_owner?: RunAsOwner;
  definition?: { triggers?: ReadonlyArray<{ type: string }> } | null;
}

const initiatorRestriction = (
  definition: RunAsSubject['definition']
): RunAsPermissionReason | undefined => {
  const triggers = definition?.triggers ?? [];
  if (triggers.some(({ type }) => type === 'scheduled')) return 'has_schedule';
  if (triggers.some(({ type }) => type === 'alert')) return 'has_alert_action';
  // Registered event types have arbitrary IDs. A form has its own run identity.
  if (triggers.some(({ type }) => type !== 'manual' && type !== 'form')) return 'has_event_trigger';
};

/** Determines which destinations the caller may select, independently of the current mode. */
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
  const { run_as_owner: creator } = workflow;
  let owner: RunAsPermission;
  if (!creator?.profile_uid) {
    owner = { allowed: false, reason: 'owner_has_no_profile' };
  } else if (!isOwner(creator, caller)) {
    owner = { allowed: false, reason: 'not_owner' };
  } else {
    owner = { allowed: canEdit };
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
