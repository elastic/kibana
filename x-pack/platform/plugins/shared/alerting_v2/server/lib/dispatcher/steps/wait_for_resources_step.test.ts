/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createLoggerService } from '../../services/logger_service/logger_service.mock';
import { createMockResourceManager } from '../../services/resource_service/resource_manager.mock';
import { ResourceManager } from '../../services/resource_service/resource_manager';
import type { IRetryService } from '../../services/retry_service/types';
import { ALERT_ACTIONS_RESOURCE_KEY } from '../../../resources/datastreams/alert_actions';
import { ALERT_EVENTS_RESOURCE_KEY } from '../../../resources/datastreams/alert_events';
import { DispatcherPipeline } from '../execution_pipeline';
import {
  createDispatcherPipelineInput,
  createDispatcherPipelineState,
} from '../fixtures/test_utils';
import { WaitForResourcesStep } from './wait_for_resources_step';

describe('WaitForResourcesStep', () => {
  let step: WaitForResourcesStep;
  let resourceManager: ReturnType<typeof createMockResourceManager>;

  beforeEach(() => {
    resourceManager = createMockResourceManager();
    step = new WaitForResourcesStep(resourceManager);
  });

  it('waits only for the dispatcher resources, honouring the tick signal, and continues execution', async () => {
    const { loggerService } = createLoggerService();
    resourceManager.waitForResources.mockResolvedValue(undefined);

    const state = createDispatcherPipelineState();
    const result = await step.execute(state, loggerService);

    expect(result).toEqual({ type: 'continue' });
    expect(resourceManager.waitForResources).toHaveBeenCalledTimes(1);
    expect(resourceManager.waitForResources).toHaveBeenCalledWith(
      [ALERT_EVENTS_RESOURCE_KEY, ALERT_ACTIONS_RESOURCE_KEY],
      { signal: state.input.signal }
    );
  });

  it('propagates errors from resource manager', async () => {
    const { loggerService } = createLoggerService();
    const error = new Error('Resource initialization failed');
    resourceManager.waitForResources.mockRejectedValue(error);

    const state = createDispatcherPipelineState();

    await expect(step.execute(state, loggerService)).rejects.toThrow(
      'Resource initialization failed'
    );
  });

  it('ends the tick as aborted when the tick signal fires while waiting', async () => {
    const { loggerService } = createLoggerService();
    const passthroughRetryService: IRetryService = { retry: (callback) => callback() };
    const manager = new ResourceManager(loggerService, passthroughRetryService);
    const neverReady = { initialize: () => new Promise<void>(() => {}) };
    manager.registerResource(ALERT_EVENTS_RESOURCE_KEY, neverReady);
    manager.registerResource(ALERT_ACTIONS_RESOURCE_KEY, neverReady);
    manager.startInitialization();

    const controller = new AbortController();
    const pipeline = new DispatcherPipeline([new WaitForResourcesStep(manager)]);

    const run = pipeline.execute(
      createDispatcherPipelineInput({ signal: controller.signal }),
      loggerService
    );
    controller.abort();

    await expect(run).resolves.toMatchObject({ completed: false, haltReason: 'aborted' });
  });
});
