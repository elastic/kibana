/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InsightsProvider } from '../types';
import { ProviderRegistry } from './provider_registry';

const createProvider = (overrides: Partial<InsightsProvider> = {}): InsightsProvider =>
  ({
    id: 'rules',
    label: 'Rules',
    metrics: [{ id: 'executions', label: 'Executions' }],
    changeHistoryScope: { module: 'alerting', dataset: 'rules', objectType: 'rule' },
    authorize: jest.fn().mockResolvedValue({}),
    getMetrics: jest.fn().mockResolvedValue({}),
    ...overrides,
  }) as InsightsProvider;

describe('ProviderRegistry', () => {
  it('returns registered providers by id and in a list', () => {
    const registry = new ProviderRegistry();
    const rules = createProvider();
    const monitors = createProvider({ id: 'monitors' });
    registry.register(rules);
    registry.register(monitors);

    expect(registry.get('rules')).toBe(rules);
    expect(registry.get('unknown')).toBeUndefined();
    expect(registry.list()).toEqual([rules, monitors]);
  });

  it('rejects an empty id', () => {
    const registry = new ProviderRegistry();
    expect(() => registry.register(createProvider({ id: '' }))).toThrow();
    expect(registry.list()).toEqual([]);
  });

  it('rejects a duplicate id and keeps the first provider', () => {
    const registry = new ProviderRegistry();
    const first = createProvider();
    registry.register(first);

    expect(() => registry.register(createProvider())).toThrow();
    expect(registry.get('rules')).toBe(first);
  });

  it('rejects duplicate metric ids', () => {
    const registry = new ProviderRegistry();
    const metrics = [
      { id: 'executions', label: 'Executions' },
      { id: 'executions', label: 'Runs' },
    ];

    expect(() => registry.register(createProvider({ metrics }))).toThrow();
    expect(registry.get('rules')).toBeUndefined();
  });

  it('rejects registrations after being sealed', () => {
    const registry = new ProviderRegistry();
    registry.register(createProvider());
    registry.seal();

    expect(() => registry.register(createProvider({ id: 'late' }))).toThrow();
    expect(registry.get('late')).toBeUndefined();
    expect(registry.get('rules')).toBeDefined();
  });
});
