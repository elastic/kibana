/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCoreSetupMock } from '@kbn/core-lifecycle-server-mocks/src/core_setup.mock';
import {
  WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID,
  WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID,
  WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID,
  WORKFLOWS_LIBRARY_ENABLED_SETTING_ID,
  WORKFLOWS_PAGES_ENABLED_SETTING_ID,
  WORKFLOWS_UI_SETTING_ID,
  WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID,
} from '@kbn/workflows';
import type { WorkflowsServerPluginSetupDeps } from './types';
import { registerUISettings } from './ui_settings';

describe('Workflows Management UI Settings', () => {
  let coreSetupMock: ReturnType<typeof createCoreSetupMock>;

  beforeEach(() => {
    coreSetupMock = createCoreSetupMock();
  });

  it('should register workflows UI settings', () => {
    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps);

    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_UI_SETTING_ID]: {
          description: expect.any(String),
          name: expect.any(String),
          schema: expect.any(Object),
          value: true,
          readonly: false,
          requiresPageReload: true,
          category: ['workflows'],
        },
        [WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID]: {
          description: expect.any(String),
          name: expect.any(String),
          schema: expect.any(Object),
          value: false,
          readonly: false,
          category: ['workflows'],
        },
        [WORKFLOWS_EXPERIMENTAL_FEATURES_SETTING_ID]: {
          description: expect.any(String),
          name: expect.any(String),
          schema: expect.any(Object),
          value: false,
          experimental: true,
          requiresPageReload: true,
          readonly: false,
          category: ['workflows'],
        },
      })
    );
  });

  it('should register UI settings and global UI settings only once', () => {
    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps);

    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledTimes(1);
    expect(coreSetupMock.uiSettings.registerGlobal).toHaveBeenCalledTimes(1);
    expect(coreSetupMock.uiSettings.registerGlobal).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_LIBRARY_ENABLED_SETTING_ID]: expect.objectContaining({
          name: 'Workflow Template library',
          value: true,
          readonly: true,
          readonlyMode: 'ui',
          requiresPageReload: true,
        }),
        [WORKFLOWS_GLOBAL_EXECUTIONS_VIEW_ENABLED_SETTING_ID]: expect.objectContaining({
          name: 'Workflow Executions view',
          description: expect.stringContaining('execution flyout'),
          value: true,
          readonly: true,
          readonlyMode: 'ui',
          requiresPageReload: true,
        }),
        [WORKFLOWS_EXECUTION_TREE_ENABLED_SETTING_ID]: expect.objectContaining({
          name: 'Workflow execution tree',
          value: false,
          readonly: true,
          readonlyMode: 'ui',
          requiresPageReload: true,
        }),
      })
    );
  });

  it('registers the page kill switch only with the pages option on', () => {
    const registeredGlobalIds = () =>
      coreSetupMock.uiSettings.registerGlobal.mock.calls.flatMap(([settings]) =>
        Object.keys(settings)
      );

    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps);
    expect(registeredGlobalIds()).not.toContain(WORKFLOWS_PAGES_ENABLED_SETTING_ID);

    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps, { pagesEnabled: true });
    expect(registeredGlobalIds()).toContain(WORKFLOWS_PAGES_ENABLED_SETTING_ID);
  });

  it('should include license text if serverless is false', () => {
    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps);

    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_UI_SETTING_ID]: expect.objectContaining({
          description: expect.stringContaining('Requires <b>enterprise</b> license'),
        }),
      })
    );
  });

  it('should not include license text if serverless is true', () => {
    registerUISettings(coreSetupMock, { serverless: {} } as WorkflowsServerPluginSetupDeps);

    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_UI_SETTING_ID]: expect.objectContaining({
          description: expect.not.stringContaining('Requires <b>enterprise</b> license'),
        }),
      })
    );
  });

  it('should register managed workflow visibility setting copy', () => {
    registerUISettings(coreSetupMock, {} as WorkflowsServerPluginSetupDeps);

    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID]: expect.objectContaining({
          name: 'Show managed workflows',
          description: expect.stringContaining(
            'Allows users with the required workflow privileges to display managed workflows and their executions in workflow experiences.'
          ),
        }),
      })
    );
    expect(coreSetupMock.uiSettings.register).toHaveBeenCalledWith(
      expect.objectContaining({
        [WORKFLOWS_UI_SHOW_MANAGED_WORKFLOWS_SETTING_ID]: expect.objectContaining({
          description: expect.stringContaining(
            'Editing, disabling, or deleting them may cause unexpected behavior or break product functionality.'
          ),
        }),
      })
    );
  });
});
