/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { runHealthChecks } from './run_checks';

const ok = (area: string) => async () => [
  { area, status: 'warning', item: 'x', reason: 'r', fix: 'none' } as never,
];

describe('runHealthChecks', () => {
  it('turns a throwing check into unverified and keeps the other results', async () => {
    const result = await runHealthChecks({
      infrastructure: async () => {
        throw new Error('boom');
      },
      automations: ok('automations'),
      model: async () => [],
      connectors: async () => [],
      alert_triggers: async () => [],
    });
    expect(result.checks.map(({ area, status }) => [area, status])).toEqual([
      ['infrastructure', 'unverified'],
      ['automations', 'warning'],
    ]);
    expect(result.status).toBe('warning');
  });

  it('never reports healthy when a check is unverified', async () => {
    const result = await runHealthChecks({
      infrastructure: async () => {
        throw new Error('boom');
      },
      automations: async () => [],
      model: async () => [],
      connectors: async () => [],
      alert_triggers: async () => [],
    });
    expect(result.status).toBe('unverified');
  });
});
