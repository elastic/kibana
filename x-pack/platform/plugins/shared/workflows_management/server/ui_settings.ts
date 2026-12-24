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
  WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID,
  WORKFLOWS_FORMS_ENABLED_SETTING_ID,
  WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID,
  WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
  WORKFLOWS_UI_SEMANTIC_ZOOM_SETTING_ID,
  WORKFLOWS_UI_SETTING_ID,
  WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID,
} from '@kbn/workflows/common/constants';
import type { WorkflowsServerPluginSetupDeps } from './types';
import { WORKFLOWS_DOCUMENTATION_URL } from '../common';

export const registerUISettings = (
  { uiSettings }: CoreSetup,
  plugins: WorkflowsServerPluginSetupDeps,
  { formsEnabled }: { formsEnabled: boolean } = { formsEnabled: false }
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
    [WORKFLOWS_UI_SEMANTIC_ZOOM_SETTING_ID]: {
      description: i18n.translate('workflows.uiSettings.semanticZoom.description', {
        defaultMessage:
          'Folds the workflow graph into cards of related steps when zoomed out. Steps are tagged by the browser’s on-device model where it is available. Requires experimental features.',
      }),
      name: i18n.translate('workflows.uiSettings.semanticZoom.name', {
        defaultMessage: 'Elastic Workflows: Semantic zoom',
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
  });

  // TODO: register unconditionally when forms graduate, like the `workflow-form` type.
  if (formsEnabled) {
    uiSettings.registerGlobal({
      [WORKFLOWS_FORMS_ENABLED_SETTING_ID]: {
        name: i18n.translate('workflows.uiSettings.formsEnabled.name', {
          defaultMessage: 'Workflow forms',
        }),
        description: i18n.translate('workflows.uiSettings.formsEnabled.description', {
          defaultMessage:
            'Serves public workflow forms. Turn it off to take every form offline at once.',
        }),
        schema: schema.boolean(),
        value: true,
        requiresPageReload: false,
      },
    });
  }
};
