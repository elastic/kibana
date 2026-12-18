/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { WORKFLOWS_MANAGEMENT_FEATURE_ID, WorkflowsManagementUiActions } from '@kbn/workflows';

import { ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING } from '../../../../../common/constants';
import type { MissingPrivileges } from '../../../../common/hooks/use_missing_privileges';
import { useKibana } from '../../../../common/lib/kibana';

const EMPTY_MISSING_PRIVILEGES: MissingPrivileges = {
  featurePrivileges: [],
  indexPrivileges: [],
};

const toMissingPrivileges = (missing: string[]): MissingPrivileges => ({
  featurePrivileges: missing.length > 0 ? [[WORKFLOWS_MANAGEMENT_FEATURE_ID, missing]] : [],
  indexPrivileges: [],
});

export interface UseHasWorkflowsPrivileges {
  /** `true` when the user is allowed to execute (run) workflows. */
  hasWorkflowsExecute: boolean;
  /** `true` when the user is allowed to read workflows (needed to view execution details). */
  hasWorkflowsRead: boolean;
  /**
   * A ready-to-render `MissingPrivileges` object listing the workflows privileges missing to run
   * Attack Discovery, i.e. `execute` (empty when nothing is missing). Running a workflow does not
   * require `read`.
   */
  missingPrivileges: MissingPrivileges;
  /**
   * A ready-to-render `MissingPrivileges` object listing the `read` privilege when it is missing.
   * Only the surfaces that show workflow execution details need it.
   */
  missingReadPrivileges: MissingPrivileges;
}

/**
 * Reads the `workflowsManagement` UI capabilities (`readWorkflow` / `executeWorkflow`)
 * used by Attack Discovery 2.0 surfaces, returning boolean flags plus ready-to-render
 * `MissingPrivileges` objects for the "Insufficient privileges" callouts: `execute` for running
 * Attack Discovery and `read` for viewing workflow execution details.
 *
 * The hook only evaluates capabilities when the `attackDiscoveryWorkflowsEnabled`
 * feature flag is ON. When the flag is OFF (e.g. Serverless Essentials, where the
 * feature and capabilities are absent) it is inert: it reports full access and no
 * missing privileges so nothing is gated and no callout is shown.
 */
export const useHasWorkflowsPrivileges = (): UseHasWorkflowsPrivileges => {
  const { application, featureFlags, uiSettings } = useKibana().services;
  const isWorkflowsEnabled =
    featureFlags.useBooleanValue('securitySolution.attackDiscoveryWorkflowsEnabled', true) &&
    uiSettings.get(ENABLE_ATTACK_DISCOVERY_WORKFLOWS_SETTING, false);

  return useMemo<UseHasWorkflowsPrivileges>(() => {
    if (!isWorkflowsEnabled) {
      return {
        hasWorkflowsExecute: true,
        hasWorkflowsRead: true,
        missingPrivileges: EMPTY_MISSING_PRIVILEGES,
        missingReadPrivileges: EMPTY_MISSING_PRIVILEGES,
      };
    }

    const workflowsCapabilities = application.capabilities[WORKFLOWS_MANAGEMENT_FEATURE_ID];
    const hasWorkflowsRead = workflowsCapabilities?.[WorkflowsManagementUiActions.read] === true;
    const hasWorkflowsExecute =
      workflowsCapabilities?.[WorkflowsManagementUiActions.execute] === true;

    return {
      hasWorkflowsExecute,
      hasWorkflowsRead,
      missingPrivileges: toMissingPrivileges(hasWorkflowsExecute ? [] : ['execute']),
      missingReadPrivileges: toMissingPrivileges(hasWorkflowsRead ? [] : ['read']),
    };
  }, [application.capabilities, isWorkflowsEnabled]);
};
