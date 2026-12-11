/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { CoreSetup } from '@kbn/core/server';
import { i18n } from '@kbn/i18n';
import {
  WORKFLOWS_ERROR_PANEL_AI_DIAGNOSE_SETTING_ID,
  WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID,
  WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID,
  WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID,
  WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
  WORKFLOWS_PAGES_ENABLED_SETTING_ID,
  WORKFLOWS_UI_SETTING_ID,
  WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID,
} from '@kbn/workflows/common/constants';
import type { WorkflowsServerPluginSetupDeps } from './types';
import { WORKFLOWS_DOCUMENTATION_URL } from '../common';

export const registerUISettings = (
  { uiSettings }: CoreSetup,
  plugins: WorkflowsServerPluginSetupDeps,
  { pagesEnabled }: { pagesEnabled: boolean } = { pagesEnabled: false }
) => {
  let licenseText = '';

  if (!plugins.serverless) {
    licenseText = i18n.translate('workflows.uiSettings.ui.licenseText', {
      defaultMessage: 'Requires {license} license.',
      values: { license: '<b>enterprise</b>' },
    });
  }

  uiSettings.register({
    [WORKFLOWS_UI_SETTING_ID]: {
      description: i18n.translate('workflows.uiSettings.ui.description', {
        defaultMessage:
          'Enables Elastic Workflows and related experiences. {licenseText} {learnMoreLink}',
        values: {
          learnMoreLink: `<a href="${WORKFLOWS_DOCUMENTATION_URL}" target="_blank" rel="noreferrer noopener">${i18n.translate(
            'workflows.uiSettings.ui.learnMore',
            { defaultMessage: 'Learn more' }
          )}</a>.`,
          licenseText,
        },
      }),
      name: i18n.translate('workflows.uiSettings.ui.name', {
        defaultMessage: 'Elastic Workflows',
      }),
      schema: schema.boolean(),
      value: true,
      readonly: false,
      requiresPageReload: true,
      category: ['workflows'],
    },
    [WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID]: {
      description: i18n.translate('workflows.uiSettings.showManagedWorkflows.description', {
        defaultMessage:
          'Allows users with the required workflow privileges to display managed workflows and their executions in workflow experiences. ' +
          'Managed workflows are maintained by Elastic and power certain functionality. ' +
          'Editing, disabling, or deleting them may cause unexpected behavior or break product functionality.',
      }),
      name: i18n.translate('workflows.uiSettings.showManagedWorkflows.name', {
        defaultMessage: 'Show managed workflows',
      }),
      schema: schema.boolean(),
      value: false,
      readonly: false,
      category: ['workflows'],
    },
    [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: {
      description: i18n.translate('workflows.uiSettings.experimentalFeatures.description', {
        defaultMessage: 'Enables experimental features for Elastic Workflows.',
      }),
      name: i18n.translate('workflows.uiSettings.experimentalFeatures.name', {
        defaultMessage: 'Elastic Workflows: Experimental Features',
      }),
      schema: schema.boolean(),
      value: false,
      experimental: true,
      requiresPageReload: true,
      readonly: false,
      category: ['workflows'],
    },
    [WORKFLOWS_ERROR_PANEL_AI_DIAGNOSE_SETTING_ID]: {
      description: i18n.translate('workflows.uiSettings.errorPanelAiDiagnose.description', {
        defaultMessage:
          'Enables the "Diagnose with AI" action on failed-step error panels in the execution flyout.',
      }),
      name: i18n.translate('workflows.uiSettings.errorPanelAiDiagnose.name', {
        defaultMessage: 'Workflows: AI Agent failure diagnosis',
      }),
      schema: schema.boolean(),
      value: true,
      experimental: true,
      requiresPageReload: false,
      readonly: false,
      category: ['workflows'],
    },
  });

  uiSettings.registerGlobal({
    [WORKFLOWS_LIBRARY_ENABLED_SETTING_ID]: {
      name: i18n.translate('workflows.uiSettings.libraryEnabled.name', {
        defaultMessage: 'Workflow Template library',
      }),
      description: i18n.translate('workflows.uiSettings.libraryEnabled.description', {
        defaultMessage: 'Enables the Workflow Template library.',
      }),
      schema: schema.boolean(),
      value: true,
      readonly: true,
      readonlyMode: 'ui',
      requiresPageReload: true,
    },
    [WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID]: {
      name: i18n.translate('workflows.uiSettings.globalExecutionsViewEnabled.name', {
        defaultMessage: 'Workflow Executions view',
      }),
      description: i18n.translate('workflows.uiSettings.globalExecutionsViewEnabled.description', {
        defaultMessage:
          'Enables the global Workflow Executions view and the execution flyout on the workflow detail page.',
      }),
      schema: schema.boolean(),
      value: true,
      readonly: true,
      readonlyMode: 'ui',
      requiresPageReload: true,
    },
    [WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID]: {
      name: i18n.translate('workflows.uiSettings.executionTreeEnabled.name', {
        defaultMessage: 'Workflow execution tree',
      }),
      description: i18n.translate('workflows.uiSettings.executionTreeEnabled.description', {
        defaultMessage:
          'Enables the diagram of the workflow runs started by other runs, opened from the execution flyout.',
      }),
      schema: schema.boolean(),
      value: false,
      readonly: true,
      readonlyMode: 'ui',
      requiresPageReload: true,
    },
  });

  // TODO: register unconditionally when pages graduate, like the `workflow-page` type.
  if (pagesEnabled) {
    uiSettings.registerGlobal({
      [WORKFLOWS_PAGES_ENABLED_SETTING_ID]: {
        name: i18n.translate('workflows.uiSettings.pagesEnabled.name', {
          defaultMessage: 'Workflow pages',
        }),
        description: i18n.translate('workflows.uiSettings.pagesEnabled.description', {
          defaultMessage:
            'Serves public workflow pages. Turn it off to take every page offline at once.',
        }),
        schema: schema.boolean(),
        value: true,
        requiresPageReload: false,
      },
    });
  }
};
