/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createConfidenceServerProvider } from '@spotify-confidence/openfeature-server-provider-local/node';
import {
  ConfidenceProviderWrapper,
  fromConfidenceFlagName,
  toConfidenceFlagName,
} from './confidence_provider_wrapper';

jest.mock('@spotify-confidence/openfeature-server-provider-local/node', () => ({
  createConfidenceServerProvider: jest.fn(),
}));

const createConfidenceServerProviderMock = createConfidenceServerProvider as jest.MockedFunction<
  typeof createConfidenceServerProvider
>;

describe('ConfidenceProviderWrapper', () => {
  const confidenceProvider = {
    metadata: { name: 'ConfidenceServerProviderLocal' },
    events: {},
    resolve: jest.fn(),
    resolveBooleanEvaluation: jest.fn(),
    resolveStringEvaluation: jest.fn(),
    resolveNumberEvaluation: jest.fn(),
    resolveObjectEvaluation: jest.fn(),
  };

  let wrapper: ConfidenceProviderWrapper;

  beforeEach(() => {
    jest.clearAllMocks();
    createConfidenceServerProviderMock.mockReturnValue(
      confidenceProvider as unknown as ReturnType<typeof createConfidenceServerProvider>
    );
    wrapper = new ConfidenceProviderWrapper({ flagClientSecret: 'secret', encryptionKey: 'key' });
  });

  describe('flag name encoding', () => {
    test.each([
      ['fleet.enableOtlpOutput', 'fleet---enable--otlp--output'],
      ['alertingV2.esqlResponseFormat', 'alerting--v2---esql--response--format'],
      [
        'core.eventLoopWatchdog.profiling.ui.enabled',
        'core---event--loop--watchdog---profiling---ui---enabled',
      ],
      ['myPlugin.ABC', 'my--plugin-----a--b--c'],
      ['nightshift', 'nightshift'],
    ])('maps %s <-> %s', (kibanaKey, confidenceName) => {
      expect(toConfidenceFlagName(kibanaKey)).toBe(confidenceName);
      expect(fromConfidenceFlagName(confidenceName)).toBe(kibanaKey);
    });
  });

  test('evaluates the value property of the encoded flag', async () => {
    await wrapper.resolveBooleanEvaluation('fleet.enableOtlpOutput', false, { kind: 'multi' });
    expect(confidenceProvider.resolveBooleanEvaluation).toHaveBeenCalledWith(
      'fleet---enable--otlp--output.value',
      false,
      { kind: 'multi' }
    );
  });

  describe('getAllFlags', () => {
    test('returns the values keyed by the Kibana flag names, without logging exposures', async () => {
      confidenceProvider.resolve.mockResolvedValue({
        flags: {
          'fleet---enable--otlp--output': { value: { value: true } },
          'alerting--v2---esql--response--format': { value: { value: 'json' } },
          'no--match': { value: null },
        },
        resolveId: 'id',
        resolveToken: 'token',
      });

      await expect(wrapper.getAllFlags({ kind: 'multi' })).resolves.toEqual({
        'fleet.enableOtlpOutput': true,
        'alertingV2.esqlResponseFormat': 'json',
      });
      expect(confidenceProvider.resolve).toHaveBeenCalledWith({ kind: 'multi' }, [], false);
    });

    test('throws when the resolution fails', async () => {
      confidenceProvider.resolve.mockResolvedValue({
        flags: {},
        resolveId: '',
        resolveToken: '',
        errorCode: 'PROVIDER_NOT_READY',
        errorMessage: 'Provider is not ready',
      });

      await expect(
        wrapper.getAllFlags({ kind: 'multi' })
      ).rejects.toThrowErrorMatchingInlineSnapshot(
        `"Failed to resolve Confidence flags: PROVIDER_NOT_READY Provider is not ready"`
      );
    });
  });
});
