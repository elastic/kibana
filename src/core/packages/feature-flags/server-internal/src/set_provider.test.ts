/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { OpenFeature, type Provider } from '@openfeature/server-sdk';
import { setProvider } from './set_provider';
import { loggerMock, type MockedLogger } from '@kbn/logging-mocks';

describe('setProvider', () => {
  const fakeProvider = { metadata: { name: 'fake provider' } } as Provider;
  let logger: MockedLogger;

  beforeEach(() => {
    logger = loggerMock.create();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  test('sets the provider and logs the success', async () => {
    const spy = jest.spyOn(OpenFeature, 'setProviderAndWait').mockResolvedValue();

    await setProvider(fakeProvider, logger);

    expect(spy).toHaveBeenCalledWith(fakeProvider);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(logger.info.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "Feature flags provider successfully set up.",
        ],
      ]
    `);
  });

  test('logs the failure without retrying (and does not throw/reject)', async () => {
    const spy = jest
      .spyOn(OpenFeature, 'setProviderAndWait')
      .mockRejectedValue(new Error('Something went terribly wrong!'));

    await expect(setProvider(fakeProvider, logger)).resolves.toBeUndefined();

    expect(spy).toHaveBeenCalledTimes(1);
    expect(logger.info).not.toHaveBeenCalled();
    expect(logger.error.mock.calls).toMatchInlineSnapshot(`
      Array [
        Array [
          "Failed to set up the feature flags provider: Something went terribly wrong!. Flags may evaluate to their default values until it recovers.",
          Object {
            "error": [Error: Something went terribly wrong!],
          },
        ],
      ]
    `);
  });

  test('does not initialize the same provider instance again (why failures are not retried)', async () => {
    const initialize = jest.fn().mockRejectedValue(new Error('Failed to initialize'));
    const provider = { metadata: { name: 'failing provider' }, initialize } as unknown as Provider;

    await expect(OpenFeature.setProviderAndWait(provider)).rejects.toThrow('Failed to initialize');
    await OpenFeature.setProviderAndWait(provider);

    expect(initialize).toHaveBeenCalledTimes(1);
    await OpenFeature.clearProviders();
  });
});
