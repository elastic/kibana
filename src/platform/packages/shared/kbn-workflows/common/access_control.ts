/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import {
  ACCESS_CONTROL_MAX_ENTRIES,
  createAccessControlSchema,
  resolveEntityAccess,
} from '@kbn/entity-access-control';
import type { AccessControl, EntityAccessDecision } from '@kbn/entity-access-control';
import { lazySchema, z } from '@kbn/zod/v4';

export const WORKFLOW_ACCESS_CONTROL_ROLES = ['viewer', 'executor', 'editor'] as const;
export type WorkflowAccessControlRole = (typeof WORKFLOW_ACCESS_CONTROL_ROLES)[number];
export type WorkflowAccessControl = AccessControl<WorkflowAccessControlRole>;
const baseAccessControlSchema = createAccessControlSchema(WORKFLOW_ACCESS_CONTROL_ROLES);
const baseAccessControlEntrySchema = baseAccessControlSchema.shape.entries.unwrap().element;

const workflowAccessControlEntrySchema = baseAccessControlEntrySchema
  .extend({
    type: baseAccessControlEntrySchema.shape.type.describe(
      'Principal type for the access grant. Only `user` is supported.'
    ),
    id: baseAccessControlEntrySchema.shape.id.describe(
      'Kibana user profile UID of the user granted access.'
    ),
    role: baseAccessControlEntrySchema.shape.role.describe(
      'Role to grant the user: `viewer` (read), `executor` (read and run), or `editor` (read, run, and edit). The user must already have the matching Workflows privileges in the space.'
    ),
  })
  .describe('Per-user access grant for a private workflow.');

export const workflowAccessControlSchema = baseAccessControlSchema
  .extend({
    access_mode: baseAccessControlSchema.shape.access_mode.describe(
      'Visibility mode for the workflow. `public` allows any user in the space to access the workflow according to their Workflows privileges. `private` limits access to the workflow owner, the users listed in `entries`, and superusers, who can view the workflow and change its sharing settings.'
    ),
    entries: lazySchema(() =>
      z
        .array(workflowAccessControlEntrySchema)
        .max(ACCESS_CONTROL_MAX_ENTRIES)
        .default([])
        .describe(
          'Per-user role grants applied when `access_mode` is `private`. Defaults to an empty array (owner-only). Ignored when `access_mode` is `public`.'
        )
    ),
  })
  .describe('Sharing and access control settings for the workflow.');
export const storedWorkflowAccessControlSchema = workflowAccessControlSchema
  .extend({
    entries: workflowAccessControlSchema.shape.entries
      .unwrap()
      .element.extend({ added_at: z.string() })
      .array()
      .max(ACCESS_CONTROL_MAX_ENTRIES),
  })
  .optional();
export type WorkflowAccessOperation = 'read' | 'execute' | 'edit' | 'manage';
export type WorkflowPermissions = Record<WorkflowAccessOperation, boolean>;

export interface WorkflowAccessSubject {
  access_control?: WorkflowAccessControl;
  owner_id?: string;
}

const ADMIN_OVERRIDE_OPERATIONS = new Set<WorkflowAccessOperation>(['read', 'manage']);
const operationRoles: Record<WorkflowAccessOperation, readonly WorkflowAccessControlRole[]> = {
  read: WORKFLOW_ACCESS_CONTROL_ROLES,
  execute: ['executor', 'editor'],
  edit: ['editor'],
  manage: [],
};

/** Resolves workflow ACL decisions independently of feature privileges. */
export const getWorkflowAccessDecisions = (
  workflow: WorkflowAccessSubject,
  profileId: string | undefined,
  isAdmin = false
): Record<WorkflowAccessOperation, EntityAccessDecision> => {
  const { access_control: accessControl, owner_id: ownerId } = workflow;
  const can = (operation: WorkflowAccessOperation) =>
    resolveEntityAccess({
      accessControl: accessControl ?? { access_mode: 'public', entries: [] },
      ownerId,
      profileId,
      roles: operationRoles[operation],
      isAdmin: isAdmin && ADMIN_OVERRIDE_OPERATIONS.has(operation),
    });
  if (!accessControl || accessControl.access_mode === 'public') {
    return { read: 'allowed', execute: 'allowed', edit: 'allowed', manage: can('manage') };
  }
  return {
    read: can('read'),
    execute: can('execute'),
    edit: can('edit'),
    manage: can('manage'),
  };
};

/** Resolves workflow ACL permissions independently of feature privileges. */
export const getWorkflowPermissions = (
  workflow: WorkflowAccessSubject,
  profileId: string | undefined,
  isAdmin = false
): WorkflowPermissions =>
  toWorkflowPermissions(getWorkflowAccessDecisions(workflow, profileId, isAdmin));

export const toWorkflowPermissions = (
  decisions: Record<WorkflowAccessOperation, EntityAccessDecision>
): WorkflowPermissions => {
  return {
    read: decisions.read !== 'denied',
    execute: decisions.execute !== 'denied',
    edit: decisions.edit !== 'denied',
    manage: decisions.manage !== 'denied',
  };
};
