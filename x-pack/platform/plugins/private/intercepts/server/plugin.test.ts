/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { coreMock } from '@kbn/core/server/mocks';
import { createUsageCollectionSetupMock } from '@kbn/usage-collection-plugin/server/mocks';
import { InterceptsServerPlugin } from './plugin';
import {
  interceptTriggerRecordSavedObject,
  interceptInteractionUserRecordSavedObject,
} from './saved_objects';
import {
  TRIGGER_INFO_API_ROUTE,
  TRIGGER_USER_INTERACTION_METADATA_API_ROUTE,
} from '../common/constants';

describe('InterceptsServerPlugin', () => {
  let interceptsPlugin: InterceptsServerPlugin;
  let coreSetupMock: ReturnType<typeof coreMock.createSetup>;
  const usageCollectionSetupMock = createUsageCollectionSetupMock();
  const initContext = coreMock.createPluginInitializerContext();

  beforeEach(() => {
    interceptsPlugin = new InterceptsServerPlugin(initContext);
  });

  describe('setup', () => {
    it('should register the backing saved object types for the intercept plugin', () => {
      coreSetupMock = coreMock.createSetup();

      interceptsPlugin.setup(coreSetupMock, { usageCollection: usageCollectionSetupMock });

      expect(coreSetupMock.savedObjects.registerType).toHaveBeenCalledWith(
        interceptTriggerRecordSavedObject
      );

      expect(coreSetupMock.savedObjects.registerType).toHaveBeenCalledWith(
        interceptInteractionUserRecordSavedObject
      );
    });

    it.each([
      { ui: true, backgroundTasks: true },
      { ui: true, backgroundTasks: false },
      { ui: false, backgroundTasks: true },
    ])('should register the intercept routes on a node with roles %o', (roles) => {
      const enabledInitContext = coreMock.createPluginInitializerContext({ enabled: true });
      enabledInitContext.node.roles = { ...enabledInitContext.node.roles, ...roles };
      coreSetupMock = coreMock.createSetup();

      new InterceptsServerPlugin(enabledInitContext).setup(coreSetupMock, {
        usageCollection: usageCollectionSetupMock,
      });

      const routers = coreSetupMock.http.createRouter.mock.results.map(
        ({ value }) => value as ReturnType<typeof coreSetupMock.http.createRouter>
      );
      const routes = routers.flatMap(({ get, post }) => [
        ...get.mock.calls.map(([{ path }]) => `GET ${path}`),
        ...post.mock.calls.map(([{ path }]) => `POST ${path}`),
      ]);

      expect(coreSetupMock.http.registerRouteHandlerContext).toHaveBeenCalledWith(
        'triggerInfo',
        expect.any(Function)
      );
      expect(routes).toEqual(
        expect.arrayContaining([
          `POST ${TRIGGER_INFO_API_ROUTE}`,
          `GET ${TRIGGER_USER_INTERACTION_METADATA_API_ROUTE}`,
          `POST ${TRIGGER_USER_INTERACTION_METADATA_API_ROUTE}`,
        ])
      );
    });

    it('should not register the intercept routes when the plugin is disabled', () => {
      const disabledInitContext = coreMock.createPluginInitializerContext({ enabled: false });
      coreSetupMock = coreMock.createSetup();

      new InterceptsServerPlugin(disabledInitContext).setup(coreSetupMock, {
        usageCollection: usageCollectionSetupMock,
      });

      expect(coreSetupMock.http.createRouter).not.toHaveBeenCalled();
      expect(coreSetupMock.http.registerRouteHandlerContext).not.toHaveBeenCalled();
    });
  });
});
