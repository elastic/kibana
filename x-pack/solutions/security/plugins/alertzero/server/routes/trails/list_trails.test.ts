/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core-http-server-mocks';
import { ALERTZERO_TRAILS_URL, INTERNAL_API_ACCESS } from '@kbn/alertzero-common';
import { ALERTZERO_API_PRIVILEGE_READ } from '../../../common/constants';
import { listTrails } from '../../trails/list_trails';
import { listTrailsByVerdict } from '../../trails/list_trails_by_verdict';
import { createFakeManagement } from '../../trails/__fixtures__/fake_trail_deps';
import { createRouteContextMock } from '../route_context.mock';
import { itMapsServiceErrors, setupTrailRoute } from './__fixtures__/trail_route_harness';
import { registerListTrailsRoute } from './list_trails';

jest.mock('../../trails/list_trails');
jest.mock('../../trails/list_trails_by_verdict');

const listTrailsMock = jest.mocked(listTrails);
const listTrailsByVerdictMock = jest.mocked(listTrailsByVerdict);

const { management } = createFakeManagement();

const callRoute = async (
  harness: ReturnType<typeof setupTrailRoute>,
  query: Record<string, unknown> = { range: '24h', page: 1, perPage: 20 },
  context = createRouteContextMock()
) => {
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest({ query });
  await harness.handler(context, request, response);
  return { response, request };
};

describe('registerListTrailsRoute', () => {
  beforeEach(() => {
    listTrailsMock.mockReset();
    listTrailsByVerdictMock.mockReset();
  });

  it('registers GET <url> with access internal and alertzero_read only', () => {
    const { routeConfig, versionConfig } = setupTrailRoute(registerListTrailsRoute, { management });

    expect(routeConfig.path).toBe(ALERTZERO_TRAILS_URL);
    expect(routeConfig.access).toBe(INTERNAL_API_ACCESS);
    expect(routeConfig.security.authz.requiredPrivileges).toEqual([ALERTZERO_API_PRIVILEGE_READ]);
    expect(versionConfig.version).toBe('1');
  });

  describe('validation', () => {
    const { schemas } = setupTrailRoute(registerListTrailsRoute, { management });
    const validate = (query: unknown) => schemas.query?.validate(query);

    it('defaults to 24h, page 1 and 20 per page', () => {
      expect(validate({})).toEqual({ range: '24h', page: 1, perPage: 20 });
    });

    it('accepts the three ranges and coerces numeric strings', () => {
      expect(validate({ range: '30d', page: '2', perPage: '50' })).toEqual({
        range: '30d',
        page: 2,
        perPage: 50,
      });
      expect(validate({ range: '7d' })).toEqual(expect.objectContaining({ range: '7d' }));
    });

    it('rejects a range outside 24h/7d/30d with 400', () => {
      expect(() => validate({ range: '90d' })).toThrow();
      expect(() => validate({ range: '' })).toThrow();
    });

    it('rejects perPage 51, perPage 0, page 0, page 201 and a fractional page', () => {
      expect(() => validate({ perPage: 51 })).toThrow();
      expect(() => validate({ perPage: 0 })).toThrow();
      expect(() => validate({ page: 0 })).toThrow();
      expect(() => validate({ page: 201 })).toThrow();
      expect(() => validate({ page: 1.5 })).toThrow();
    });

    it.each(['true_positive', 'false_positive', 'other'])('accepts the verdict %s', (verdict) => {
      expect(validate({ verdict })).toEqual(expect.objectContaining({ verdict }));
    });

    it('has no verdict by default', () => {
      expect(validate({})).toEqual(expect.not.objectContaining({ verdict: expect.anything() }));
    });

    it('rejects a verdict outside the three groups, an empty one and an over-long one', () => {
      expect(() => validate({ verdict: 'bogus' })).toThrow();
      expect(() => validate({ verdict: '' })).toThrow();
      expect(() => validate({ verdict: 'TRUE_POSITIVE' })).toThrow();
      expect(() => validate({ verdict: 'x'.repeat(10_000) })).toThrow();
      expect(() => validate({ verdict: ['true_positive', 'other'] })).toThrow();
    });

    it('keeps page * perPage within the 10000 Elasticsearch result window', () => {
      expect(() => validate({ page: 200, perPage: 50 })).not.toThrow();
    });
  });

  it('returns 404 when the per-space setting is off, without touching any service', async () => {
    const harness = setupTrailRoute(registerListTrailsRoute, { management });

    const { response } = await callRoute(
      harness,
      { range: '24h', page: 1, perPage: 20 },
      createRouteContextMock({ settingEnabled: false })
    );

    expect(response.notFound).toHaveBeenCalled();
    expect(listTrailsMock).not.toHaveBeenCalled();
    expect(harness.asScoped).not.toHaveBeenCalled();
  });

  it('returns 503 when workflows management is unavailable', async () => {
    const harness = setupTrailRoute(registerListTrailsRoute, { management: null });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Workflows management is unavailable' },
    });
    expect(listTrailsMock).not.toHaveBeenCalled();
  });

  it('returns the service result as the body, reading with the request-scoped client', async () => {
    const harness = setupTrailRoute(registerListTrailsRoute, { management, spaceId: 'sec' });
    const body = {
      items: [
        {
          batchExecutionId: 'b1',
          workflowId: 'system-security-floor-alert-triage-batch',
          startedAt: '2026-11-20T10:00:00.000Z',
          status: 'completed',
        },
      ],
      total: 1,
      page: 2,
      perPage: 10,
    };
    listTrailsMock.mockResolvedValue(body);

    const { response, request } = await callRoute(harness, { range: '7d', page: 2, perPage: 10 });

    expect(response.ok).toHaveBeenCalledWith({ body });
    expect(listTrailsMock).toHaveBeenCalledWith(
      { range: '7d', page: 2, perPage: 10 },
      {
        management,
        esClient: harness.esClient,
        spaceId: 'sec',
        request,
        logger: harness.logger,
      }
    );
    expect(harness.asScoped).toHaveBeenCalledWith(request, { projectRouting: 'space' });
  });

  describe('with a verdict', () => {
    const body = {
      items: [],
      total: 0,
      page: 2,
      perPage: 10,
      verdictTotals: { true_positive: 0, false_positive: 0, other: 0 },
      truncated: false,
    };

    it('returns the filtered list, reading with the request-scoped client, and never the unfiltered list', async () => {
      const harness = setupTrailRoute(registerListTrailsRoute, { management, spaceId: 'sec' });
      listTrailsByVerdictMock.mockResolvedValue(body);

      const { response, request } = await callRoute(harness, {
        range: '7d',
        verdict: 'false_positive',
        page: 2,
        perPage: 10,
      });

      expect(response.ok).toHaveBeenCalledWith({ body });
      expect(listTrailsByVerdictMock).toHaveBeenCalledWith(
        { range: '7d', verdict: 'false_positive', page: 2, perPage: 10 },
        {
          management,
          esClient: harness.esClient,
          spaceId: 'sec',
          request,
          logger: harness.logger,
        }
      );
      expect(listTrailsMock).not.toHaveBeenCalled();
      expect(harness.asScoped).toHaveBeenCalledWith(request, { projectRouting: 'space' });
    });

    it('without a verdict takes the unfiltered path only', async () => {
      const harness = setupTrailRoute(registerListTrailsRoute, { management });
      listTrailsMock.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 20 });

      await callRoute(harness);

      expect(listTrailsMock).toHaveBeenCalledTimes(1);
      expect(listTrailsByVerdictMock).not.toHaveBeenCalled();
    });

    describe('service errors', () => {
      itMapsServiceErrors(async (error) => {
        const harness = setupTrailRoute(registerListTrailsRoute, { management });
        listTrailsByVerdictMock.mockRejectedValue(error);
        const { response } = await callRoute(harness, {
          range: '24h',
          verdict: 'other',
          page: 1,
          perPage: 20,
        });
        return { response, logger: harness.logger };
      });
    });
  });

  it('does not touch the proposals service or the conversations client', async () => {
    const harness = setupTrailRoute(registerListTrailsRoute, {
      management,
      proposalsMissing: true,
    });
    listTrailsMock.mockResolvedValue({ items: [], total: 0, page: 1, perPage: 20 });

    const { response } = await callRoute(harness);

    expect(response.ok).toHaveBeenCalled();
    expect(harness.getProposalsService).not.toHaveBeenCalled();
    expect(harness.getScopedClient).not.toHaveBeenCalled();
  });

  describe('service errors', () => {
    itMapsServiceErrors(async (error) => {
      const harness = setupTrailRoute(registerListTrailsRoute, { management });
      listTrailsMock.mockRejectedValue(error);
      const { response } = await callRoute(harness);
      return { response, logger: harness.logger };
    });
  });
});
