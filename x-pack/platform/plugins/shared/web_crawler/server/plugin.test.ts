/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { of } from 'rxjs';
import { coreMock } from '@kbn/core/server/mocks';
import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import {
  WEB_CRAWLS_PATH,
  WEB_CRAWL_CANCEL_PATH,
  WEB_CRAWL_INDICES_PATH,
  WEB_CRAWL_INFERENCE_ENDPOINTS_PATH,
  WEB_CRAWL_PATH,
  WEB_CRAWL_SCHEDULES_PATH,
  WEB_CRAWL_SCHEDULE_ENABLED_PATH,
  WEB_CRAWL_SCHEDULE_PATH,
  WEB_CRAWL_SCHEDULE_RUN_PATH,
} from '../common/constants';
import { WEB_CRAWL_STEP_ID } from '../common/web_crawl_step';
import { WebCrawlerPlugin } from './plugin';
import { MANAGED_WORKFLOW_OWNER } from './web_crawl/schedule_service';
import { WEB_CRAWL_TASK_TYPE } from './web_crawl/task';

describe('WebCrawlerPlugin', () => {
  let core: ReturnType<typeof coreMock.createSetup>;
  let router: ReturnType<ReturnType<typeof coreMock.createSetup>['http']['createRouter']>;
  let features: ReturnType<typeof featuresPluginMock.createSetup>;
  let taskManager: ReturnType<typeof taskManagerMock.createSetup>;
  let plugin: WebCrawlerPlugin;

  const getPaths = (calls: Array<[{ path: string }, ...unknown[]]>) =>
    calls.map(([{ path }]) => path);

  beforeEach(() => {
    jest.clearAllMocks();
    core = coreMock.createSetup();
    router = core.http.createRouter();
    core.http.createRouter.mockReturnValue(router);
    features = featuresPluginMock.createSetup();
    taskManager = taskManagerMock.createSetup();
    plugin = new WebCrawlerPlugin(coreMock.createPluginInitializerContext());
  });

  it('registers the crawl task, the routes and the feature that shows the crawls page', () => {
    plugin.setup(core, { features, taskManager });

    expect(Object.keys(taskManager.registerTaskDefinitions.mock.calls[0][0])).toEqual([
      WEB_CRAWL_TASK_TYPE,
    ]);
    expect(getPaths(jest.mocked(router.post).mock.calls)).toEqual([
      WEB_CRAWLS_PATH,
      WEB_CRAWL_CANCEL_PATH,
      WEB_CRAWL_SCHEDULES_PATH,
      WEB_CRAWL_SCHEDULE_RUN_PATH,
    ]);
    expect(getPaths(jest.mocked(router.get).mock.calls)).toEqual([
      WEB_CRAWLS_PATH,
      WEB_CRAWL_PATH,
      WEB_CRAWL_INFERENCE_ENDPOINTS_PATH,
      WEB_CRAWL_INDICES_PATH,
      WEB_CRAWL_SCHEDULES_PATH,
    ]);
    expect(getPaths(jest.mocked(router.put).mock.calls)).toEqual([WEB_CRAWL_SCHEDULE_PATH]);
    expect(getPaths(jest.mocked(router.patch).mock.calls)).toEqual([
      WEB_CRAWL_SCHEDULE_ENABLED_PATH,
    ]);
    expect(getPaths(jest.mocked(router.delete).mock.calls)).toEqual([
      WEB_CRAWL_PATH,
      WEB_CRAWL_SCHEDULE_PATH,
    ]);
    expect(features.registerElasticsearchFeature).toHaveBeenCalledWith({
      id: 'web_crawls',
      management: { data: ['web_crawls'] },
      privileges: [{ requiredClusterPrivileges: ['monitor'], ui: [] }],
    });
    expect(core.getStartServices).not.toHaveBeenCalled();
  });

  describe('workflows integration', () => {
    const loadStep = async (isEnabled: boolean) => {
      const coreStart = coreMock.createStart();
      coreStart.featureFlags.getBooleanValue$.mockReturnValue(of(isEnabled));
      core.getStartServices.mockResolvedValue([coreStart, { taskManager: {} }, undefined]);
      const workflowsExtensions = workflowsExtensionsMock.createSetup();
      plugin.setup(core, { features, taskManager, workflowsExtensions });
      expect(workflowsExtensions.registerManagedWorkflowOwner).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER
      );
      const [definitionOrLoader] = workflowsExtensions.registerStepDefinition.mock.calls[0];
      const definition = await (typeof definitionOrLoader === 'function'
        ? definitionOrLoader()
        : definitionOrLoader);
      expect(coreStart.featureFlags.getBooleanValue$).toHaveBeenCalledWith(
        'webCrawler.enabled',
        false
      );
      return definition;
    };

    it('registers the workflow step when the feature flag is on', async () => {
      await expect(loadStep(true)).resolves.toEqual(
        expect.objectContaining({ id: WEB_CRAWL_STEP_ID, start: expect.any(Function) })
      );
    });

    it('does not register the workflow step when the feature flag is off', async () => {
      await expect(loadStep(false)).resolves.toBeUndefined();
    });

    it('marks the managed workflows client ready on start', async () => {
      const coreStart = coreMock.createStart();
      const workflowsExtensionsStart = workflowsExtensionsMock.createStart();
      const managedClient = { ready: jest.fn() };
      workflowsExtensionsStart.initManagedWorkflowsClient.mockResolvedValue(managedClient as never);

      plugin.start(coreStart, {
        taskManager: taskManagerMock.createStart(),
        workflowsExtensions: workflowsExtensionsStart,
      });

      await Promise.resolve();
      expect(workflowsExtensionsStart.initManagedWorkflowsClient).toHaveBeenCalledWith(
        MANAGED_WORKFLOW_OWNER
      );
      expect(managedClient.ready).toHaveBeenCalledTimes(1);
    });
  });
});
