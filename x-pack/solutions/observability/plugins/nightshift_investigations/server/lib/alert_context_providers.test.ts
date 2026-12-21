/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { MAX_RULE_TYPE_CONTEXT_LENGTH, type AlertSnapshot } from '../../common';
import {
  ALERT_CONTEXT_PROVIDER_TIMEOUT_MS,
  createAlertContextProviderRegistry,
} from './alert_context_providers';

const snapshot: AlertSnapshot = {
  id: 'alert-1',
  rule_id: 'rule-1',
  rule_name: 'Checkout availability burn rate',
  rule_type_id: 'slo.rules.burnRate',
  rule_category: 'SLO burn rate',
  status: 'active',
  start: '2026-12-07T14:17:00.000Z',
};
const alert = { 'slo.id': 'checkout-availability' };
const request = httpServerMock.createKibanaRequest();

describe('createAlertContextProviderRegistry', () => {
  const logger = loggingSystemMock.createLogger();

  it('adds the context of the provider registered for the rule type', async () => {
    const registry = createAlertContextProviderRegistry(logger);
    const provide = jest.fn().mockResolvedValue('<slo_context>…</slo_context>');
    registry.register({ ruleTypeIds: ['slo.rules.burnRate'], provide });

    expect(registry.has('slo.rules.burnRate')).toBe(true);
    await expect(
      registry.enrich({ snapshot, alert, spaceId: 'space-1', request })
    ).resolves.toEqual({
      ...snapshot,
      rule_type_context: '<slo_context>…</slo_context>',
    });
    expect(provide).toHaveBeenCalledWith({
      alert,
      spaceId: 'space-1',
      request,
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps the snapshot unchanged without a provider, or when the provider has nothing', async () => {
    const registry = createAlertContextProviderRegistry(logger);

    expect(registry.has('slo.rules.burnRate')).toBe(false);
    await expect(registry.enrich({ snapshot, alert, spaceId: 'space-1', request })).resolves.toBe(
      snapshot
    );

    registry.register({
      ruleTypeIds: ['slo.rules.burnRate'],
      provide: jest.fn().mockResolvedValue(undefined),
    });
    await expect(registry.enrich({ snapshot, alert, spaceId: 'space-1', request })).resolves.toBe(
      snapshot
    );
  });

  it('refuses a second provider for the same rule type', () => {
    const registry = createAlertContextProviderRegistry(logger);
    registry.register({ ruleTypeIds: ['slo.rules.burnRate'], provide: jest.fn() });

    expect(() =>
      registry.register({ ruleTypeIds: ['other', 'slo.rules.burnRate'], provide: jest.fn() })
    ).toThrow('An alert context provider is already registered for rule type slo.rules.burnRate');
  });

  it('keeps the snapshot unchanged and logs when the provider fails', async () => {
    const registry = createAlertContextProviderRegistry(logger);
    registry.register({
      ruleTypeIds: ['slo.rules.burnRate'],
      provide: jest.fn().mockRejectedValue(new Error('SLO not found')),
    });

    await expect(registry.enrich({ snapshot, alert, spaceId: 'space-1', request })).resolves.toBe(
      snapshot
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Alert context provider for rule type slo.rules.burnRate failed: SLO not found'
    );
  });

  it('keeps the snapshot unchanged and logs when the provider does not answer in time', async () => {
    jest.useFakeTimers();
    try {
      const registry = createAlertContextProviderRegistry(logger);
      let providerSignal: AbortSignal | undefined;
      registry.register({
        ruleTypeIds: ['slo.rules.burnRate'],
        provide: ({ signal }) => {
          providerSignal = signal;
          return new Promise<string>(() => {});
        },
      });

      const enriched = registry.enrich({ snapshot, alert, spaceId: 'space-1', request });
      expect(providerSignal?.aborted).toBe(false);
      await jest.advanceTimersByTimeAsync(ALERT_CONTEXT_PROVIDER_TIMEOUT_MS);

      expect(providerSignal?.aborted).toBe(true);
      await expect(enriched).resolves.toBe(snapshot);
      expect(logger.warn).toHaveBeenCalledWith(
        `Alert context provider for rule type slo.rules.burnRate failed: timed out after ${ALERT_CONTEXT_PROVIDER_TIMEOUT_MS} ms`
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('truncates a context longer than the snapshot allows', async () => {
    const registry = createAlertContextProviderRegistry(logger);
    registry.register({
      ruleTypeIds: ['slo.rules.burnRate'],
      provide: jest.fn().mockResolvedValue('x'.repeat(MAX_RULE_TYPE_CONTEXT_LENGTH + 10)),
    });

    const { rule_type_context: context } = await registry.enrich({
      snapshot,
      alert,
      spaceId: 'space-1',
      request,
    });

    expect(context).toHaveLength(MAX_RULE_TYPE_CONTEXT_LENGTH);
    expect(context?.endsWith('…')).toBe(true);
  });
});
