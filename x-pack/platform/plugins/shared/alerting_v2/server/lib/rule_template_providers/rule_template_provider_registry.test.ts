/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SavedObjectsClientContract } from '@kbn/core/server';
import type { RuleTemplateResponse } from '@kbn/alerting-v2-schemas';
import { createLoggerService } from '../services/logger_service/logger_service.mock';
import { RuleTemplateProviderRegistry } from './rule_template_provider_registry';

const makeTemplate = (id: string, name: string): RuleTemplateResponse =>
  ({
    id,
    engine: 'v2',
    rule: {
      kind: 'alert',
      enabled: true,
      metadata: { name, tags: [] },
      time_field: '@timestamp',
      schedule: { every: '1m', lookback: '5m' },
      query: { base: 'FROM logs-* | STATS c = COUNT(*)', breach: { segment: 'WHERE c > 1' } },
      recovery: { strategy: 'condition', segment: 'WHERE c <= 1' },
      no_data: { strategy: 'ignore' },
    },
  }) as unknown as RuleTemplateResponse;

describe('RuleTemplateProviderRegistry', () => {
  const savedObjectsClient = {} as SavedObjectsClientContract;

  it('returns an empty list when no providers are registered', async () => {
    const registry = new RuleTemplateProviderRegistry();

    await expect(registry.resolveAll({ savedObjectsClient })).resolves.toEqual([]);
  });

  it('merges templates across all registered providers and passes request context', async () => {
    const registry = new RuleTemplateProviderRegistry();
    const first = makeTemplate('t-1', 'First');
    const second = makeTemplate('t-2', 'Second');
    const getFirst = jest.fn().mockResolvedValue([first]);
    const getSecond = jest.fn().mockResolvedValue([second]);

    registry.register({ id: 'first', getTemplates: getFirst });
    registry.register({ id: 'second', getTemplates: getSecond });

    const resolved = await registry.resolveAll({ savedObjectsClient });

    expect(resolved).toEqual([first, second]);
    expect(getFirst).toHaveBeenCalledWith({ savedObjectsClient });
    expect(getSecond).toHaveBeenCalledWith({ savedObjectsClient });
  });

  it('throws when registering a duplicate provider id', () => {
    const registry = new RuleTemplateProviderRegistry();
    registry.register({ id: 'apm', getTemplates: async () => [] });

    expect(() => registry.register({ id: 'apm', getTemplates: async () => [] })).toThrow(
      'Rule template provider "apm" is already registered'
    );
  });

  it('isolates provider failures, logs a warning, and returns templates from healthy providers', async () => {
    const registry = new RuleTemplateProviderRegistry();
    const { loggerService } = createLoggerService();
    const warnSpy = jest.spyOn(loggerService, 'warn');
    const healthy = makeTemplate('t-healthy', 'Healthy');

    registry.register({
      id: 'failing',
      getTemplates: async () => {
        throw new Error('settings unavailable');
      },
    });
    registry.register({
      id: 'healthy',
      getTemplates: async () => [healthy],
    });

    const resolved = await registry.resolveAll({ savedObjectsClient }, loggerService);

    expect(resolved).toEqual([healthy]);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        code: 'RULE_TEMPLATE_PROVIDER_FAILED',
        error: expect.objectContaining({ message: 'settings unavailable' }),
      })
    );
  });
});
