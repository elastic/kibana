/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import { createSlo, fetchApplicationSlos } from './slo_api';

/** The calls of a mocked `http` method: its overloads make the typed mock calls a one-tuple. */
const callsOf = (mock: { mock: { calls: ReadonlyArray<readonly unknown[]> } }): unknown[][] =>
  mock.mock.calls.map((call) => [...call]);

const isSloPath = (args: unknown[]): boolean => String(args[0]).includes('/slos');

describe('createSlo', () => {
  const setup = () => {
    const { http } = coreMock.createStart();
    http.post.mockImplementation(async (...args: unknown[]) =>
      isSloPath(args) ? { id: 'slo-1' } : { id: 'rule-1' }
    );
    return http;
  };

  it('creates the SLO of the template, then a burn-rate rule on it', async () => {
    const http = setup();
    const created = await createSlo(
      http,
      { templateId: 'lcp', serviceName: 'shop' },
      { withBurnRateRule: true }
    );

    expect(created).toEqual({ id: 'slo-1', name: 'Good LCP (shop)', ruleCreated: true });
    expect(http.post).toHaveBeenCalledTimes(2);
    const [[sloPath, sloOptions], [rulePath, ruleOptions]] = callsOf(http.post);
    expect(sloPath).toBe('/api/observability/slos');
    expect(sloOptions).toMatchObject({ version: '2023-10-31' });
    expect(JSON.parse(String((sloOptions as { body?: string }).body))).toMatchObject({
      budgetingMethod: 'occurrences',
      indicator: { type: 'sli.kql.custom' },
    });
    expect(rulePath).toBe('/api/alerting/rule');
    expect(JSON.parse(String((ruleOptions as { body?: string }).body))).toMatchObject({
      rule_type_id: 'slo.rules.burnRate',
      params: { sloId: 'slo-1' },
    });
  });

  it('writes no rule unless asked to', async () => {
    const http = setup();
    const created = await createSlo(
      http,
      { templateId: 'lcp', serviceName: 'shop' },
      { withBurnRateRule: false }
    );
    expect(created.ruleCreated).toBe(false);
    expect(http.post).toHaveBeenCalledTimes(1);
  });

  it('keeps the SLO when the rule cannot be created, and says so', async () => {
    const http = setup();
    http.post.mockImplementation(async (...args: unknown[]) => {
      if (isSloPath(args)) {
        return { id: 'slo-1' };
      }
      throw new Error('Forbidden');
    });
    await expect(
      createSlo(http, { templateId: 'lcp', serviceName: 'shop' }, { withBurnRateRule: true })
    ).resolves.toEqual({
      id: 'slo-1',
      name: 'Good LCP (shop)',
      ruleCreated: false,
      ruleError: 'Forbidden',
    });
  });

  it('does not create a rule for an SLO that failed', async () => {
    const http = setup();
    http.post.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(
      createSlo(http, { templateId: 'lcp', serviceName: 'shop' }, { withBurnRateRule: true })
    ).rejects.toThrow('Forbidden');
    expect(http.post).toHaveBeenCalledTimes(1);
  });
});

describe('fetchApplicationSlos', () => {
  it('asks for the SLOs tagged with the application, quoted', async () => {
    const { http } = coreMock.createStart();
    http.get.mockResolvedValue({ results: [], page: 1, perPage: 100, total: 0 });
    await fetchApplicationSlos(http, 'my "app"');
    expect(http.get).toHaveBeenCalledWith(
      '/api/observability/slos',
      expect.objectContaining({
        version: '2023-10-31',
        query: expect.objectContaining({
          kqlQuery: 'slo.tags: "digital-experience-slo:application:my \\"app\\""',
        }),
      })
    );
  });
});
