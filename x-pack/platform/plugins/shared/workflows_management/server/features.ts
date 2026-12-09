/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WORKFLOW_KI_TYPE } from '@kbn/agent-builder-elastic-ai-index-ki-types';
import { DEFAULT_APP_CATEGORIES } from '@kbn/core-application-common';
import type { KibanaFeatureConfig, SubFeaturePrivilegeConfig } from '@kbn/features-plugin/common';
import { i18n } from '@kbn/i18n';
import {
  WORKFLOWS_MANAGEMENT_FEATURE_ID,
  WorkflowsManagementApiActions,
  WorkflowsManagementUiActions,
} from '@kbn/workflows';
import { WORKFLOW_PAGE_SAVED_OBJECT_TYPE } from './pages/page_saved_object';

// The kibana feature configuration for the Workflows Management plugin.
export const WorkflowsManagementFeatureConfig: KibanaFeatureConfig = {
  id: WORKFLOWS_MANAGEMENT_FEATURE_ID,
  name: i18n.translate('workflows.featureRegistry.workflowsManagementFeatureName', {
    defaultMessage: 'Workflows',
  }),
  category: DEFAULT_APP_CATEGORIES.kibana,
  app: [],
  order: 3000,
  minimumLicense: 'enterprise',
  privileges: {
    // Nothing at top level privileges, all specific actions are managed by sub_features privileges below
    all: { app: [], api: [], savedObject: { all: [], read: [] }, ui: [] },
    read: { app: [], api: [], savedObject: { all: [], read: [] }, ui: [] },
  },
  subFeatures: [
    {
      name: i18n.translate('workflows.featureRegistry.workflowsManagementSubFeatureName', {
        defaultMessage: 'Workflows Actions',
      }),
      privilegeGroups: [
        {
          groupType: 'independent',
          privileges: [
            {
              id: 'workflow_create',
              name: i18n.translate('workflows.featureRegistry.createWorkflowSubFeaturePrivilege', {
                defaultMessage: 'Create',
              }),
              includeIn: 'all',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.create],
              ui: [WorkflowsManagementUiActions.create],
            },
            {
              id: 'workflow_update',
              name: i18n.translate('workflows.featureRegistry.updateWorkflowSubFeaturePrivilege', {
                defaultMessage: 'Update',
              }),
              includeIn: 'all',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.update],
              ui: [WorkflowsManagementUiActions.update],
            },
            {
              id: 'workflow_delete',
              name: i18n.translate('workflows.featureRegistry.deleteWorkflowSubFeaturePrivilege', {
                defaultMessage: 'Delete',
              }),
              includeIn: 'all',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.delete],
              ui: [WorkflowsManagementUiActions.delete],
            },
            {
              id: 'workflow_execute',
              name: i18n.translate('workflows.featureRegistry.executeWorkflowSubFeaturePrivilege', {
                defaultMessage: 'Execute',
              }),
              includeIn: 'all',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.execute],
              ui: [WorkflowsManagementUiActions.execute],
            },
            {
              id: 'workflow_read',
              name: i18n.translate('workflows.featureRegistry.readWorkflowSubFeaturePrivilege', {
                defaultMessage: 'Read',
              }),
              includeIn: 'read',
              savedObject: { all: [], read: [] },
              aiIndex: { read: [WORKFLOW_KI_TYPE] },
              api: [WorkflowsManagementApiActions.read],
              ui: [WorkflowsManagementUiActions.read],
            },
            {
              id: 'workflow_execution_read',
              name: i18n.translate(
                'workflows.featureRegistry.readWorkflowExecutionSubFeaturePrivilege',
                { defaultMessage: 'Read Workflow Execution' }
              ),
              includeIn: 'read',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.readExecution],
              ui: [WorkflowsManagementUiActions.readExecution],
            },
            {
              id: 'workflow_execution_cancel',
              name: i18n.translate(
                'workflows.featureRegistry.cancelWorkflowExecutionSubFeaturePrivilege',
                { defaultMessage: 'Cancel Workflow Execution' }
              ),
              includeIn: 'all',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.cancelExecution],
              ui: [WorkflowsManagementUiActions.cancelExecution],
            },
          ],
        },
      ],
    },
    {
      name: i18n.translate('workflows.featureRegistry.managedWorkflowsSubFeatureName', {
        defaultMessage: 'Managed Workflows Actions',
      }),
      description: i18n.translate(
        'workflows.featureRegistry.managedWorkflowsSubFeatureDescription',
        { defaultMessage: 'Managed workflow actions need explicit assignment' }
      ),
      privilegeGroups: [
        {
          groupType: 'independent',
          privileges: [
            {
              id: 'workflow_read_managed',
              name: i18n.translate(
                'workflows.featureRegistry.readManagedWorkflowsSubFeaturePrivilege',
                { defaultMessage: 'Read managed workflows' }
              ),
              includeIn: 'read',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.readManaged],
              ui: [WorkflowsManagementUiActions.readManaged],
            },
            {
              id: 'workflow_execution_read_managed',
              name: i18n.translate(
                'workflows.featureRegistry.readManagedWorkflowExecutionSubFeaturePrivilege',
                { defaultMessage: 'Read managed workflow execution' }
              ),
              includeIn: 'read',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.readManagedExecution],
              ui: [WorkflowsManagementUiActions.readManagedExecution],
            },
            {
              id: 'workflow_update_managed',
              name: i18n.translate(
                'workflows.featureRegistry.updateManagedWorkflowsSubFeaturePrivilege',
                { defaultMessage: 'Update managed workflows' }
              ),
              includeIn: 'none',
              savedObject: { all: [], read: [] },
              api: [WorkflowsManagementApiActions.updateManaged],
              ui: [],
            },
          ],
        },
      ],
    },
  ],
};

const workflowPageManagePrivilege: SubFeaturePrivilegeConfig = {
  id: 'workflow_page_manage',
  name: i18n.translate('workflows.featureRegistry.manageWorkflowPagesSubFeaturePrivilege', {
    defaultMessage: 'Manage Pages',
  }),
  includeIn: 'all',
  savedObject: { all: [WORKFLOW_PAGE_SAVED_OBJECT_TYPE], read: [] },
  api: [WorkflowsManagementApiActions.managePages],
  ui: [WorkflowsManagementUiActions.managePages],
};

const workflowSecretManagePrivilege: SubFeaturePrivilegeConfig = {
  id: 'workflow_secret_manage',
  name: i18n.translate('workflows.featureRegistry.manageWorkflowSecretsSubFeaturePrivilege', {
    defaultMessage: 'Manage Secrets',
  }),
  includeIn: 'all',
  // The secrets plugin stores secrets with its internal user, so no saved object access is needed.
  savedObject: { all: [], read: [] },
  api: [WorkflowsManagementApiActions.manageSecrets],
  ui: [WorkflowsManagementUiActions.manageSecrets],
};

/**
 * Features whose privilege is registered only while the feature is enabled. A shipped privilege id
 * is hard to remove, so each waits for its feature to graduate.
 * TODO: move a privilege into `WorkflowsManagementFeatureConfig` when its feature graduates.
 */
const GATED_FEATURES = ['pages', 'secrets'] as const;
export type GatedFeature = (typeof GATED_FEATURES)[number];

const gatedPrivileges: Record<GatedFeature, SubFeaturePrivilegeConfig> = {
  pages: workflowPageManagePrivilege,
  secrets: workflowSecretManagePrivilege,
};

/** Returns the feature config, with the privileges of the enabled gated features. */
export const getWorkflowsManagementFeatureConfig = (
  enabledFeatures: Record<GatedFeature, boolean>
): KibanaFeatureConfig => {
  const [actions, ...otherSubFeatures] = WorkflowsManagementFeatureConfig.subFeatures ?? [];
  const privileges = GATED_FEATURES.filter((feature) => enabledFeatures[feature]).map(
    (feature) => gatedPrivileges[feature]
  );
  if (privileges.length === 0 || !actions) {
    return WorkflowsManagementFeatureConfig;
  }
  const [group, ...otherGroups] = actions.privilegeGroups;
  return {
    ...WorkflowsManagementFeatureConfig,
    subFeatures: [
      {
        ...actions,
        privilegeGroups: [
          { ...group, privileges: [...group.privileges, ...privileges] },
          ...otherGroups,
        ],
      },
      ...otherSubFeatures,
    ],
  };
};
