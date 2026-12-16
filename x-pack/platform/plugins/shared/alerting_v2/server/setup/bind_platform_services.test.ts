/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DiagnosticResult } from '@elastic/elasticsearch';
import { errors } from '@elastic/elasticsearch';
import { Container, ContainerModule } from 'inversify';
import { Logger } from '@kbn/core-di';
import { loggingSystemMock } from '@kbn/core-logging-server-mocks';
import { ResourceManager } from '../lib/services/resource_service/resource_manager';
import { REQUEST_RETRY_POLICY, STARTUP_RETRY_POLICY } from '../lib/services/retry_service';
import { bindPlatformServices } from './bind_platform_services';

describe('bindPlatformServices - retry policies', () => {
  let container: Container;

  beforeEach(() => {
    container = new Container({ defaultScope: 'Singleton' });
    container.bind(Logger).toConstantValue(loggingSystemMock.createLogger());
    container.load(new ContainerModule((options) => bindPlatformServices(options)));
    // Every full jitter delay becomes 1ms, so exhausting a budget takes milliseconds.
    jest.spyOn(Math, 'random').mockReturnValue(0);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('retries resource initialization with the startup budget, not the request one', async () => {
    const resourceManager = container.get(ResourceManager);
    const initialize = jest
      .fn<Promise<void>, []>()
      .mockRejectedValue(new errors.ResponseError({ statusCode: 503 } as DiagnosticResult));
    resourceManager.registerResource('r1', { initialize });

    await expect(resourceManager.ensureResourceReady('r1')).rejects.toThrow();

    expect(STARTUP_RETRY_POLICY.maxRetries).toBeGreaterThan(REQUEST_RETRY_POLICY.maxRetries);
    expect(initialize).toHaveBeenCalledTimes(STARTUP_RETRY_POLICY.maxRetries + 1);
  });
});
