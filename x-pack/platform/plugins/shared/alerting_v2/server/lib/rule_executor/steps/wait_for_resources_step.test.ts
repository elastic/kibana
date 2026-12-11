/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { WaitForResourcesStep } from './wait_for_resources_step';
import { collectStreamResults, createPipelineStream, createRulePipelineState } from '../test_utils';
import { createRuleExecutionInput } from '../../test_utils';
import { RuleExecutionCancellationError } from '../../execution_context';
import { createLoggerService } from '../../services/logger_service/logger_service.mock';
import { createMockResourceManager } from '../../services/resource_service/resource_manager.mock';
import { ResourceManager } from '../../services/resource_service/resource_manager';
import type { IRetryService } from '../../services/retry_service/types';
import { ALERT_ACTIONS_RESOURCE_KEY } from '../../../resources/datastreams/alert_actions';
import { ALERT_EVENTS_RESOURCE_KEY } from '../../../resources/datastreams/alert_events';

describe('WaitForResourcesStep', () => {
  let step: WaitForResourcesStep;
  let resourceManager: ReturnType<typeof createMockResourceManager>;

  beforeEach(() => {
    resourceManager = createMockResourceManager();
    step = new WaitForResourcesStep(resourceManager);
  });

  it('waits only for the rule executor resources, honouring the run signal, and continues execution', async () => {
    resourceManager.waitForResources.mockResolvedValue(undefined);

    const state = createRulePipelineState();
    const results = await collectStreamResults(step.executeStream(createPipelineStream([state])));

    expect(results).toEqual([{ type: 'continue', state }]);
    expect(resourceManager.waitForResources).toHaveBeenCalledTimes(1);
    expect(resourceManager.waitForResources).toHaveBeenCalledWith(
      [ALERT_EVENTS_RESOURCE_KEY, ALERT_ACTIONS_RESOURCE_KEY],
      { signal: state.input.executionContext.signal }
    );
  });

  it('propagates errors from resource manager', async () => {
    const error = new Error('Resource initialization failed');
    resourceManager.waitForResources.mockRejectedValue(error);

    const state = createRulePipelineState();

    await expect(
      collectStreamResults(step.executeStream(createPipelineStream([state])))
    ).rejects.toThrow('Resource initialization failed');
  });

  it('stops waiting with a cancellation error when the task is cancelled', async () => {
    const passthroughRetryService: IRetryService = { retry: (callback) => callback() };
    const manager = new ResourceManager(
      createLoggerService().loggerService,
      passthroughRetryService
    );
    const neverReady = { initialize: () => new Promise<void>(() => {}) };
    manager.registerResource(ALERT_EVENTS_RESOURCE_KEY, neverReady);
    manager.registerResource(ALERT_ACTIONS_RESOURCE_KEY, neverReady);
    manager.startInitialization();

    const controller = new AbortController();
    const state = createRulePipelineState({
      input: createRuleExecutionInput({ abortSignal: controller.signal }),
    });

    const run = collectStreamResults(
      new WaitForResourcesStep(manager).executeStream(createPipelineStream([state]))
    );
    controller.abort(new Error('task cancelled'));

    await expect(run).rejects.toBeInstanceOf(RuleExecutionCancellationError);
  });
});
