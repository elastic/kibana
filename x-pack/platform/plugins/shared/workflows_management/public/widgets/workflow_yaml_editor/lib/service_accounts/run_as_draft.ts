/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isAlias, isMap, isScalar, parseDocument } from 'yaml';
import { findRunAsMode } from '@kbn/workflows';
import type { RunAsPermissionReason, RunAsPermissions, WorkflowDetailDto } from '@kbn/workflows';
import {
  getInitiatorRestriction,
  readRunAs,
} from '../../../../entities/workflows/store/workflow_detail/utils/run_as_access';

const runAsPath = ['settings', 'run_as'];

export const getRunAsDraft = (yaml: string) => {
  const document = parseDocument(yaml);
  const settings = document.get('settings', true);
  const value = document.getIn(runAsPath, true);
  const scalarAlias = isAlias(value) && isScalar(value.resolve(document));
  const runAs = readRunAs(document);
  const mode: keyof RunAsPermissions | undefined = runAs
    ? (findRunAsMode(runAs) ?? 'service_account')
    : undefined;
  return {
    runAs,
    mode,
    initiatorRestriction: getInitiatorRestriction(document),
    broken:
      document.errors.length > 0 ||
      !isMap(document.contents) ||
      (settings !== undefined &&
        !isMap(settings) &&
        !(isScalar(settings) && settings.value === null)) ||
      (value !== undefined && !isScalar(value) && !scalarAlias),
    withRunAs: (next: string): string => {
      // Keep every byte outside the scalar or alias, including comments and unsaved steps.
      if (
        ((isScalar(value) && value.type !== 'BLOCK_FOLDED' && value.type !== 'BLOCK_LITERAL') ||
          scalarAlias) &&
        value.range
      ) {
        const [start, end] = value.range;
        const prefix = yaml.slice(0, start);
        const suffix = yaml.slice(end);
        const replacement = findRunAsMode(next) ?? JSON.stringify(next);
        return `${prefix}${prefix.endsWith(':') ? ' ' : ''}${replacement}${suffix.startsWith('#') ? ' ' : ''}${suffix}`;
      }
      const copy = document.clone();
      if (isScalar(settings)) copy.set('settings', { run_as: next });
      else copy.setIn(runAsPath, next);
      return copy.toString({ lineWidth: 0 });
    },
  } as const;
};

/** Only a new workflow lacks a server permission decision. Never infer grants on an existing one. */
export const getPickerPermissions = (
  workflow: WorkflowDetailDto | undefined,
  initiatorRestriction: RunAsPermissionReason | undefined,
  accountsEnabled: boolean,
  canCreateAccount: boolean,
  hasCreatorProfile: boolean
): RunAsPermissions | undefined => {
  const newUserMode = hasCreatorProfile
    ? ({ allowed: true } as const)
    : ({ allowed: false, reason: 'owner_has_no_profile' } as const);
  const permissions: RunAsPermissions | undefined = workflow
    ? workflow.run_as_permissions
    : {
        owner: newUserMode,
        initiator: newUserMode,
        service_account: canCreateAccount
          ? { allowed: true }
          : { allowed: false, reason: 'needs_bind_permission' },
      };
  if (!permissions) return;
  return {
    ...permissions,
    initiator:
      initiatorRestriction && permissions.initiator.allowed
        ? { allowed: false, reason: initiatorRestriction }
        : permissions.initiator,
    service_account: accountsEnabled ? permissions.service_account : { allowed: false },
  };
};
