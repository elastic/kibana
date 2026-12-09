/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import {
  WEB_CRAWLS_PATH,
  WEB_CRAWL_CANCEL_PATH,
  WEB_CRAWL_INFERENCE_ENDPOINTS_PATH,
  WEB_CRAWL_PATH,
} from '../common/constants';
import { WebCrawlerPlugin } from './plugin';
import { WEB_CRAWL_TASK_TYPE } from './web_crawl/task';

describe('WebCrawlerPlugin', () => {
  let core: ReturnType<typeof coreMock.createSetup>;
  let router: ReturnType<ReturnType<typeof coreMock.createSetup>['http']['createRouter']>;
  let taskManager: ReturnType<typeof taskManagerMock.createSetup>;
  let plugin: WebCrawlerPlugin;

  const getPaths = (calls: Array<[{ path: string }, ...unknown[]]>) =>
    calls.map(([{ path }]) => path);

  beforeEach(() => {
    jest.clearAllMocks();
    core = coreMock.createSetup();
    router = core.http.createRouter();
    core.http.createRouter.mockReturnValue(router);
    taskManager = taskManagerMock.createSetup();
    plugin = new WebCrawlerPlugin(coreMock.createPluginInitializerContext());
  });

  it('registers the crawl task and the routes', () => {
    plugin.setup(core, { taskManager });

    expect(Object.keys(taskManager.registerTaskDefinitions.mock.calls[0][0])).toEqual([
      WEB_CRAWL_TASK_TYPE,
    ]);
    expect(getPaths(jest.mocked(router.post).mock.calls)).toEqual([
      WEB_CRAWLS_PATH,
      WEB_CRAWL_CANCEL_PATH,
    ]);
    expect(getPaths(jest.mocked(router.get).mock.calls)).toEqual([
      WEB_CRAWLS_PATH,
      WEB_CRAWL_PATH,
      WEB_CRAWL_INFERENCE_ENDPOINTS_PATH,
    ]);
    expect(getPaths(jest.mocked(router.delete).mock.calls)).toEqual([WEB_CRAWL_PATH]);
    expect(core.getStartServices).not.toHaveBeenCalled();
  });
});
