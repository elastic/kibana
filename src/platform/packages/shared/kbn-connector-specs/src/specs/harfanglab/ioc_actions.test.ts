/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { iocActions } from './ioc_actions';
import { API, makeCtx, run } from './test_helpers';

describe('HarfangLab EDR indicator actions', () => {
  it('declares who can run what', () => {
    expect(
      Object.entries(iocActions).map(([name, { isTool, scope }]) => [name, isTool, scope])
    ).toEqual([
      ['listIocSources', true, 'read'],
      ['createIoc', false, 'write'],
    ]);
  });

  it('finds indicator sources by name', async () => {
    const page = { count: 1, next: null, previous: null, results: [{ id: '7', name: 'soc' }] };
    const { ctx, calls } = makeCtx(() => page);
    await expect(run(iocActions, 'listIocSources', ctx, { search: 'soc' })).resolves.toEqual(page);
    expect(calls).toEqual([
      expect.objectContaining({
        method: 'GET',
        url: `${API}/threat_intelligence/IOCSource/`,
        params: { search: 'soc', limit: 20, offset: 0 },
      }),
    ]);
  });

  it.each([
    [{}, { endpoint_detection: true, block_on_agent: false, quarantine_on_agent: false }],
    [
      { detect: false, block: true },
      { endpoint_detection: false, block_on_agent: true, quarantine_on_agent: false },
    ],
    [
      { block: true, quarantine: true, description: 'case 12' },
      {
        endpoint_detection: true,
        block_on_agent: true,
        quarantine_on_agent: true,
        description: 'case 12',
      },
    ],
  ])('creates one enabled indicator with %j', async (options, flags) => {
    const { ctx, calls } = makeCtx(() => ({ id: '9' }));
    const input = { sourceId: '7', type: 'domain_name', value: 'bad.example.com', ...options };
    await expect(run(iocActions, 'createIoc', ctx, input)).resolves.toEqual({ id: '9' });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      url: `${API}/threat_intelligence/IOCRule/`,
    });
    expect(calls[0].data).toEqual({
      source_id: '7',
      type: 'domain_name',
      value: 'bad.example.com',
      enabled: true,
      ...flags,
    });
  });
});
