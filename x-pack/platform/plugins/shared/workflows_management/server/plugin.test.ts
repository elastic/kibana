/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('./api/routes', () => ({ defineRoutes: jest.fn() }));
jest.mock('./api/workflows_management_api', () => ({
  WorkflowsManagementApi: jest.fn().mockImplementation(() => ({
    setAuditLog: jest.fn(),
  })),
}));
jest.mock('./api/workflows_management_service');
jest.mock('@kbn/workflows-execution-engine/server', () => ({
  registerHitlLifecycleAuditor: jest.fn(() => jest.fn()),
}));

import { actionsMock } from '@kbn/actions-plugin/server/mocks';
import { coreMock, httpServerMock } from '@kbn/core/server/mocks';
import { asSpaceId } from '@kbn/core-spaces-common';
import { encryptedSavedObjectsMock } from '@kbn/encrypted-saved-objects-plugin/server/mocks';
import { createFileServiceFactoryMock, createFilesSetupMock } from '@kbn/files-plugin/server/mocks';
import { registerHitlLifecycleAuditor } from '@kbn/workflows-execution-engine/server';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';

import { WorkflowsService } from './api/workflows_management_service';
import { ExecutionDataViewsBootstrap } from './execution_data_views_bootstrap';
import { WorkflowsPlugin } from './plugin';

const MockedWorkflowsService = WorkflowsService as jest.MockedClass<typeof WorkflowsService>;
const mockRegisterHitlLifecycleAuditor = registerHitlLifecycleAuditor as jest.MockedFunction<
  typeof registerHitlLifecycleAuditor
>;

describe('WorkflowsPlugin', () => {
  const setStopping = jest.fn();
  const cleanupUnregisteredOrphans = jest.fn().mockResolvedValue(undefined);
  const unregisterHitlLifecycleAuditor = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockRegisterHitlLifecycleAuditor.mockReturnValue(unregisterHitlLifecycleAuditor);
    MockedWorkflowsService.mockImplementation(
      () =>
        ({
          getCoreStart: jest.fn().mockResolvedValue({ security: { authc: {} } }),
          cleanupUnregisteredOrphans,
          setStopping,
        }) as unknown as WorkflowsService
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('returns an empty start contract and clears the stopping flag', async () => {
    const initializerContext = coreMock.createPluginInitializerContext({
      enabled: true,
      logging: { console: false },
      available: true,
      library: { ttlMs: 600_000 },
      forms: { enabled: false },
      runAsModes: { enabled: true },
    });

    const plugin = new WorkflowsPlugin(initializerContext);
    const coreSetup = coreMock.createSetup();

    plugin.setup(coreSetup, {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
      files: createFilesSetupMock(),
      spaces: { spacesService: { getActiveSpace: jest.fn() } } as any,
      workflowsExtensions: workflowsExtensionsMock.createSetup(),
    });

    const start = await plugin.start(coreMock.createStart(), {
      taskManager: {} as any,
      workflowsExecutionEngine: {} as any,
      actions: {} as any,
      spaces: {} as any,
      workflowsExtensions: workflowsExtensionsMock.createStart(),
      licensing: {} as any,
      dataViews: {} as any,
      encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
      files: { fileServiceFactory: createFileServiceFactoryMock() },
    });

    expect(MockedWorkflowsService.mock.calls[0][5]).toBe(true);
    expect(start).toEqual({});
    expect(cleanupUnregisteredOrphans).toHaveBeenCalled();
    expect(setStopping).toHaveBeenCalledWith(false);
    expect(mockRegisterHitlLifecycleAuditor).toHaveBeenCalled();
  });

  it.each([
    [false, 0],
    [true, 1],
  ])(
    'with workflowsManagement.forms.enabled %s, registers the workflow-form type %s times',
    (formsEnabled, registrations) => {
      const initializerContext = coreMock.createPluginInitializerContext({
        enabled: true,
        logging: { console: false },
        available: true,
        library: { ttlMs: 600_000 },
        forms: { enabled: formsEnabled },
        runAsModes: { enabled: false },
      });
      const coreSetup = coreMock.createSetup();
      const encryptedSavedObjects = encryptedSavedObjectsMock.createSetup();

      new WorkflowsPlugin(initializerContext).setup(coreSetup, {
        encryptedSavedObjects,
        files: createFilesSetupMock(),
        spaces: { spacesService: { getActiveSpace: jest.fn() } } as any,
        workflowsExtensions: workflowsExtensionsMock.createSetup(),
      });

      const formTypeCalls = coreSetup.savedObjects.registerType.mock.calls.filter(
        ([type]) => type.name === 'workflow-form'
      );
      expect(formTypeCalls).toHaveLength(registrations);
      expect(encryptedSavedObjects.registerType).toHaveBeenCalledTimes(registrations);
    }
  );

  it('marks the workflows service as stopping on stop()', () => {
    const initializerContext = coreMock.createPluginInitializerContext({
      enabled: true,
      logging: { console: false },
      available: true,
      library: { ttlMs: 600_000 },
      forms: { enabled: false },
      runAsModes: { enabled: false },
    });

    const plugin = new WorkflowsPlugin(initializerContext);
    plugin.setup(coreMock.createSetup(), {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
      files: createFilesSetupMock(),
      spaces: { spacesService: { getActiveSpace: jest.fn() } } as any,
      workflowsExtensions: workflowsExtensionsMock.createSetup(),
    });
    plugin.start(coreMock.createStart(), {
      taskManager: {} as any,
      workflowsExecutionEngine: {} as any,
      actions: {} as any,
      spaces: {} as any,
      workflowsExtensions: workflowsExtensionsMock.createStart(),
      licensing: {} as any,
      dataViews: {} as any,
      encryptedSavedObjects: encryptedSavedObjectsMock.createStart(),
      files: { fileServiceFactory: createFileServiceFactoryMock() },
    });

    setStopping.mockClear();
    plugin.stop();

    expect(setStopping).toHaveBeenCalledWith(true);
    expect(unregisterHitlLifecycleAuditor).toHaveBeenCalled();
  });

  it('bootstraps data views with internal clients scoped to the request space', async () => {
    const initializerContext = coreMock.createPluginInitializerContext({
      enabled: true,
      logging: { console: false },
      available: true,
      library: { ttlMs: 600_000 },
      forms: { enabled: false },
      runAsModes: { enabled: false },
    });
    const plugin = new WorkflowsPlugin(initializerContext);
    const coreSetup = coreMock.createSetup();
    const coreStart = coreMock.createStart();
    const dataViews = { dataViewsServiceFactory: jest.fn() };
    coreSetup.getStartServices.mockResolvedValue([coreStart, { dataViews }, {}] as never);
    const spaces = {
      spacesService: {
        getActiveSpace: jest.fn(),
      },
    };
    const ensureForSpace = jest
      .spyOn(ExecutionDataViewsBootstrap.prototype, 'ensureForSpaceFireAndForget')
      .mockImplementation();

    plugin.setup(coreSetup, {
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
      files: createFilesSetupMock(),
      spaces: spaces as never,
      workflowsExtensions: workflowsExtensionsMock.createSetup(),
    });

    const registerRouteHandlerContext = coreSetup.http.registerRouteHandlerContext as jest.Mock;
    const contextProvider = registerRouteHandlerContext.mock.calls.find(
      ([contextName]: [string]) => contextName === 'workflowsManagement'
    )?.[1];
    expect(contextProvider).toBeDefined();
    await contextProvider?.(
      {} as never,
      httpServerMock.createKibanaRequest({ spaceId: asSpaceId('marketing') }),
      httpServerMock.createResponseFactory()
    );

    expect(coreStart.savedObjects.getUnsafeInternalClient).toHaveBeenCalledTimes(1);
    const internalSavedObjectsClient =
      coreStart.savedObjects.getUnsafeInternalClient.mock.results[0].value;
    expect(internalSavedObjectsClient.asScopedToNamespace).toHaveBeenCalledWith('marketing');
    expect(ensureForSpace).toHaveBeenCalledWith(
      'marketing',
      internalSavedObjectsClient.asScopedToNamespace.mock.results[0].value,
      coreStart.elasticsearch.client.asInternalUser
    );
    expect(coreStart.savedObjects.getScopedClient).not.toHaveBeenCalled();
  });

  it('does not register connector-event triggers when inbound events are disabled', () => {
    const actions = actionsMock.createSetup();
    (
      actions.getActionsConfigurationUtilities().isInboundEventsEnabled as jest.Mock
    ).mockReturnValue(false);
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    const plugin = new WorkflowsPlugin(
      coreMock.createPluginInitializerContext({
        enabled: true,
        logging: { console: false },
        available: true,
        library: { ttlMs: 600_000 },
        forms: { enabled: false },
        runAsModes: { enabled: false },
      })
    );

    plugin.setup(coreMock.createSetup(), {
      actions,
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
      files: createFilesSetupMock(),
      spaces: { spacesService: { getActiveSpace: jest.fn() } } as any,
      workflowsExtensions,
    });

    const connectorEventRegistrations =
      workflowsExtensions.registerTriggerDefinition.mock.calls.filter(
        ([definition]) => definition.id === 'inboundWebhook.received'
      );
    expect(connectorEventRegistrations).toHaveLength(0);
  });

  it('registers inboundWebhook.received when inbound events are enabled', () => {
    const actions = actionsMock.createSetup();
    (
      actions.getActionsConfigurationUtilities().isInboundEventsEnabled as jest.Mock
    ).mockReturnValue(true);
    const workflowsExtensions = workflowsExtensionsMock.createSetup();
    const plugin = new WorkflowsPlugin(
      coreMock.createPluginInitializerContext({
        enabled: true,
        logging: { console: false },
        available: true,
        library: { ttlMs: 600_000 },
        forms: { enabled: false },
        runAsModes: { enabled: false },
      })
    );

    plugin.setup(coreMock.createSetup(), {
      actions,
      encryptedSavedObjects: encryptedSavedObjectsMock.createSetup(),
      files: createFilesSetupMock(),
      spaces: { spacesService: { getActiveSpace: jest.fn() } } as any,
      workflowsExtensions,
    });

    expect(workflowsExtensions.registerTriggerDefinition).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'inboundWebhook.received',
        stability: 'tech_preview',
        requiresConnectorId: true,
      })
    );
  });
});
