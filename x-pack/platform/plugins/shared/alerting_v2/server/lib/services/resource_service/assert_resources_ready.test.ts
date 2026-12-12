/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ALERTING_ERROR_CODES } from '../../errors/error_codes';
import { assertResourcesReady } from './assert_resources_ready';
import { createMockResourceManager } from './resource_manager.mock';

describe('assertResourcesReady', () => {
  it('returns when every resource is ready', () => {
    const resourceManager = createMockResourceManager();
    resourceManager.isReady.mockReturnValue(true);

    expect(() => assertResourcesReady(resourceManager, ['r1', 'r2'])).not.toThrow();
    expect(resourceManager.isReady).toHaveBeenCalledWith('r1');
    expect(resourceManager.isReady).toHaveBeenCalledWith('r2');
  });

  it('throws the initialization error when a resource failed', () => {
    const resourceManager = createMockResourceManager();
    const initializationError = new Error('invalid mapping');
    resourceManager.isReady.mockImplementation((key) => key === 'r1');
    resourceManager.getInitializationError.mockImplementation((key) =>
      key === 'r3' ? initializationError : undefined
    );

    expect(() => assertResourcesReady(resourceManager, ['r1', 'r2', 'r3'])).toThrow(
      initializationError
    );
  });

  it('throws a retryable 503 ALERTING_NOT_READY when a resource is still initializing', () => {
    const resourceManager = createMockResourceManager();
    resourceManager.isReady.mockImplementation((key) => key !== 'r2');

    let thrown: unknown;
    try {
      assertResourcesReady(resourceManager, ['r1', 'r2']);
    } catch (error) {
      thrown = error;
    }

    expect(Boom.isBoom(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      output: { statusCode: 503 },
      data: { code: ALERTING_ERROR_CODES.ALERTING_NOT_READY },
      message: 'Alerting is not ready yet. Retry the request later.',
    });
  });

  it('never waits for initialization', () => {
    const resourceManager = createMockResourceManager();
    resourceManager.isReady.mockReturnValue(false);

    expect(() => assertResourcesReady(resourceManager, ['r1'])).toThrow();
    expect(resourceManager.ensureResourceReady).not.toHaveBeenCalled();
    expect(resourceManager.waitForResources).not.toHaveBeenCalled();
  });
});
