/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createFindingRiskSources } from './finding_risk_sources';

const request = {} as never;

describe('finding risk sources', () => {
  it('offers the rules of every registered source', async () => {
    const sources = createFindingRiskSources();
    sources.register({
      getRules: async () => [{ ruleId: 'a', createdAt: '2026-01-01T00:00:00Z' }],
    });
    sources.register({
      getRules: async () => [{ ruleId: 'b', createdAt: '2026-01-02T00:00:00Z' }],
    });
    expect(
      (await sources.getRules({ spaceId: 'demo', request })).map(({ ruleId }) => ruleId)
    ).toEqual(['a', 'b']);
  });

  it('offers nothing with no source, and nothing from a source with no rules', async () => {
    const sources = createFindingRiskSources();
    expect(await sources.getRules({ spaceId: 'demo', request })).toEqual([]);
    sources.register({ getRules: async () => [] });
    expect(await sources.getRules({ spaceId: 'demo', request })).toEqual([]);
  });

  it('rejects when a source throws, so the run fails and is not read as a space with no findings', async () => {
    const sources = createFindingRiskSources();
    sources.register({
      getRules: async () => [{ ruleId: 'a', createdAt: '2026-01-01T00:00:00Z' }],
    });
    sources.register({
      getRules: async () => {
        throw new Error('rules could not be read');
      },
    });
    await expect(sources.getRules({ spaceId: 'demo', request })).rejects.toThrow(
      'could not be read'
    );
  });
});
