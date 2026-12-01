/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/server/mocks';
import { featuresPluginMock } from '@kbn/features-plugin/server/mocks';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
import { workflowsExtensionsMock } from '@kbn/workflows-extensions/server/mocks';
import { RECALL_PATH } from '../common/constants';
import { ContextEnginePlugin } from './plugin';
import type { ContextEngineStartDependencies } from './types';

describe('ContextEnginePlugin', () => {
  it('serves the public _recall route', () => {
    const plugin = new ContextEnginePlugin(coreMock.createPluginInitializerContext({}));
    const coreSetup = coreMock.createSetup<ContextEngineStartDependencies>();

    plugin.setup(coreSetup, {
      features: featuresPluginMock.createSetup(),
      taskManager: taskManagerMock.createSetup(),
      workflowsExtensions: workflowsExtensionsMock.createSetup(),
    });

    const router = coreSetup.http.createRouter.mock.results[0].value;
    expect(router.versioned.post).toHaveBeenCalledWith(
      expect.objectContaining({ path: RECALL_PATH, access: 'public' })
    );
  });
});
