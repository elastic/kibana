/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  usageCollectionPluginMock,
  createCollectorFetchContextMock,
} from '@kbn/usage-collection-plugin/server/mocks';
import type { Collector } from '@kbn/usage-collection-plugin/server/mocks';
import {
  getAllFlags,
  registerUsageCollector,
  type AllFlagsGetter,
  type Usage,
} from './register_usage_collector';
import type { LDClient } from '@launchdarkly/node-server-sdk';

describe('cloudExperiments usage collector', () => {
  let collector: Collector<Usage>;
  const getAllFlagsMock: jest.MockedFunction<AllFlagsGetter> = jest.fn();

  beforeEach(() => {
    getAllFlagsMock.mockReset();
    const usageCollectionSetupMock = usageCollectionPluginMock.createSetupContract();
    registerUsageCollector(usageCollectionSetupMock, getAllFlagsMock);
    collector = usageCollectionSetupMock.registerCollector.mock
      .calls[0][0] as unknown as Collector<Usage>;
  });

  test('isReady should always be true', () => {
    expect(collector.isReady()).toStrictEqual(true);
  });

  test('should return initialized false and empty values when there is no provider', async () => {
    getAllFlagsMock.mockResolvedValue(undefined);
    await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
      flagNames: [],
      flags: {},
      initialized: false,
    });
  });

  test('should return initialized true when the provider returns no flags', async () => {
    getAllFlagsMock.mockResolvedValue({});
    await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
      flagNames: [],
      flags: {},
      initialized: true,
    });
  });

  test('should return all the flags returned by the provider', async () => {
    getAllFlagsMock.mockResolvedValue({
      'my-plugin.my-feature-flag': true,
      'my-plugin.my-other-feature-flag': 22,
    });

    await expect(collector.fetch(createCollectorFetchContextMock())).resolves.toStrictEqual({
      flagNames: ['my-plugin.my-feature-flag', 'my-plugin.my-other-feature-flag'],
      flags: {
        'my-plugin.my-feature-flag': true,
        'my-plugin.my-other-feature-flag': 22,
      },
      initialized: true,
    });
  });

  test('should propagate the provider errors', async () => {
    getAllFlagsMock.mockRejectedValue(new Error('Provider is not ready'));
    await expect(collector.fetch(createCollectorFetchContextMock())).rejects.toThrow(
      'Provider is not ready'
    );
  });
});

describe('getAllFlags (LaunchDarkly)', () => {
  test('should return all the flags returned by the client', async () => {
    const launchDarklyClient = {
      allFlagsState: jest.fn().mockResolvedValue({
        valid: true,
        allValues: jest.fn().mockReturnValue({
          'my-plugin.my-feature-flag': true,
          'my-plugin.my-other-feature-flag': 22,
        }),
      }),
    } as unknown as jest.Mocked<LDClient>; // Force-casting here because we don't need to mock the entire client

    await expect(getAllFlags(launchDarklyClient, { kind: 'multi' })).resolves.toStrictEqual({
      flagNames: ['my-plugin.my-feature-flag', 'my-plugin.my-other-feature-flag'],
      flags: {
        'my-plugin.my-feature-flag': true,
        'my-plugin.my-other-feature-flag': 22,
      },
      initialized: true,
    });
    expect(launchDarklyClient.allFlagsState).toHaveBeenCalledWith({ kind: 'multi' });
  });
});
