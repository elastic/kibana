/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual } from 'lodash';
import { type Document, parseDocument } from 'yaml';
import type { AccessControlInput } from '@kbn/entity-access-control';
import type {
  RunAsPermissionReason,
  WorkflowAccessControlRole,
  WorkflowDetailDto,
} from '@kbn/workflows';
import { findRunAsMode, getInitiatorTriggerRestriction } from '@kbn/workflows';

export type WorkflowAccessInput = AccessControlInput<WorkflowAccessControlRole>;

export interface PendingAccess {
  value: WorkflowAccessInput;
  ownerMode: boolean;
}

const toPlainObject = (document: Document): Record<string, unknown> | undefined => {
  try {
    const value: unknown = document.toJS({ maxAliasCount: 25 });
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
};

export const readRunAs = (document: Document): string | undefined => {
  const raw = document.getIn(['settings', 'run_as']);
  if (typeof raw === 'string') {
    return raw ? (findRunAsMode(raw) ?? raw) : undefined;
  }
  const settings = toPlainObject(document)?.settings;
  const value =
    settings && typeof settings === 'object' && !Array.isArray(settings)
      ? (settings as Record<string, unknown>).run_as
      : undefined;
  return typeof value === 'string' && value ? (findRunAsMode(value) ?? value) : undefined;
};

/** Check triggers in the current draft, which the server's saved permissions cannot see. */
export const getInitiatorRestriction = (document: Document): RunAsPermissionReason | undefined => {
  const triggers = toPlainObject(document)?.triggers;
  if (!Array.isArray(triggers)) return undefined;
  return getInitiatorTriggerRestriction(
    triggers.map((trigger) =>
      trigger && typeof trigger === 'object' && !Array.isArray(trigger)
        ? (trigger as { type?: unknown })
        : null
    )
  );
};

export const isOwnerMode = (yaml: string): boolean => readRunAs(parseDocument(yaml)) === 'owner';

type SavedWorkflow = Pick<
  WorkflowDetailDto,
  'definition' | 'yaml' | 'run_as_needs_repair' | 'run_as_error'
>;

/** Owner status survives unreadable YAML while the activation ID stays server-side. */
export const getPersistedRunAs = (workflow?: SavedWorkflow | null): string | undefined => {
  if (!workflow) return;
  if (
    !workflow.definition &&
    (workflow.run_as_needs_repair !== undefined || workflow.run_as_error)
  ) {
    return 'owner';
  }
  return workflow.definition?.settings?.run_as ?? readRunAs(parseDocument(workflow.yaml));
};

export const isPersistedOwnerMode = (workflow?: SavedWorkflow | null): boolean =>
  findRunAsMode(getPersistedRunAs(workflow) ?? '') === 'owner';

export const canManageAccess = (workflow?: WorkflowDetailDto): boolean =>
  !workflow || workflow.permissions?.manage === true;

/** Entering Owner discards old grants too. Only a choice against this default is consent. */
export const getAccessDefault = (
  workflow: WorkflowDetailDto | undefined,
  ownerMode: boolean
): WorkflowAccessInput => {
  if (ownerMode && (!workflow || !isPersistedOwnerMode(workflow))) {
    return { access_mode: 'private', entries: [] };
  }
  return {
    access_mode: workflow?.access_control?.access_mode ?? 'public',
    entries:
      workflow?.access_control?.entries.map(({ type, id, role }) => ({ type, id, role })) ?? [],
  };
};

export const getPendingAccess = (
  workflow: WorkflowDetailDto | undefined,
  ownerMode: boolean,
  value: WorkflowAccessInput
): PendingAccess | undefined =>
  canManageAccess(workflow) && !isEqual(getAccessDefault(workflow, ownerMode), value)
    ? { ownerMode, value }
    : undefined;

export const getAccessToSave = (
  workflow: WorkflowDetailDto | undefined,
  pending: PendingAccess | undefined,
  yaml: string
): WorkflowAccessInput | undefined =>
  pending && canManageAccess(workflow) && pending.ownerMode === isOwnerMode(yaml)
    ? pending.value
    : undefined;
