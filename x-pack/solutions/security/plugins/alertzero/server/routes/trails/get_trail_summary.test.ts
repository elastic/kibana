/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApiPrivileges } from '@kbn/core-security-server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import { ALERTZERO_TRAILS_SUMMARY_URL, INTERNAL_API_ACCESS } from '@kbn/alertzero-common';
import { ALERTZERO_API_PRIVILEGE_READ } from '../../../common/constants';
import { getTrailSummary } from '../../trails/trail_summary';
import { createRouteContextMock } from '../route_context.mock';
import { itMapsServiceErrors, setupTrailRoute } from './__fixtures__/trail_route_harness';
import { registerGetTrailSummaryRoute } from './get_trail_summary';

jest.mock('../../trails/trail_summary');

const getTrailSummaryMock = jest.mocked(getTrailSummary);

const SUMMARY = {
  range: '24h',
  unit: 'alerts',
  truePositive: 1,
  falsePositive: 2,
  inconclusive: 3,
  failed: 4,
  pendingProposals: 5,
} as const;

const callRoute = async (
  harness: ReturnType<typeof setupTrailRoute>,
  query: Record<string, unknown> = { range: '24h' },
  context = createRouteContextMock()
) => {
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest({ query });
  await harness.handler(context, request, response);
  return { response, request };
};

describe('registerGetTrailSummaryRoute', () => {
  beforeEach(() => {
    getTrailSummaryMock.mockReset();
  });

  it('registers GET <url> with access internal, alertzero_read and proposals read', () => {
    const { routeConfig, versionConfig } = setupTrailRoute(registerGetTrailSummaryRoute);

    expect(routeConfig.path).toBe(ALERTZERO_TRAILS_SUMMARY_URL);
    expect(routeConfig.access).toBe(INTERNAL_API_ACCESS);
    expect(routeConfig.security.authz.requiredPrivileges).toEqual([
      ALERTZERO_API_PRIVILEGE_READ,
      ApiPrivileges.read('proposals'),
    ]);
    expect(versionConfig.version).toBe('1');
  });

  describe('validation', () => {
    const { schemas } = setupTrailRoute(registerGetTrailSummaryRoute);
    const validate = (query: unknown) => schemas.query?.validate(query);

    it('defaults to 24h and accepts 7d and 30d', () => {
      expect(validate({})).toEqual({ range: '24h' });
      expect(validate({ range: '7d' })).toEqual({ range: '7d' });
      expect(validate({ range: '30d' })).toEqual({ range: '30d' });
    });

    it('rejects a range outside 24h/7d/30d with 400', () => {
      expect(() => validate({ range: '1h' })).toThrow();
      expect(() => validate({ range: ['24h'] })).toThrow();
    });
  });

  it('returns 404 when the per-space setting is off, without touching any service', async () => {
    const harness = setupTrailRoute(registerGetTrailSummaryRoute);

    const { response } = await callRoute(
      harness,
      { range: '24h' },
      createRouteContextMock({ settingEnabled: false })
    );

    expect(response.notFound).toHaveBeenCalled();
    expect(getTrailSummaryMock).not.toHaveBeenCalled();
    expect(harness.getProposalsService).not.toHaveBeenCalled();
  });

  it('returns 503 when the proposals plugin is unavailable', async () => {
    const harness = setupTrailRoute(registerGetTrailSummaryRoute, { proposalsMissing: true });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Proposals is unavailable' },
    });
    expect(getTrailSummaryMock).not.toHaveBeenCalled();
  });

  it('returns the service result as the body, counting with the request-scoped client', async () => {
    const harness = setupTrailRoute(registerGetTrailSummaryRoute, { spaceId: 'sec' });
    getTrailSummaryMock.mockResolvedValue({ ...SUMMARY, range: '30d' });

    const { response, request } = await callRoute(harness, { range: '30d' });

    expect(response.ok).toHaveBeenCalledWith({ body: { ...SUMMARY, range: '30d' } });
    expect(getTrailSummaryMock).toHaveBeenCalledWith(
      { range: '30d' },
      {
        esClient: harness.esClient,
        spaceId: 'sec',
        countPendingProposals: expect.any(Function),
      }
    );
    expect(harness.asScoped).toHaveBeenCalledWith(request, { projectRouting: 'space' });
  });

  it('does not need workflows management, so the summary still answers without it', async () => {
    const harness = setupTrailRoute(registerGetTrailSummaryRoute, { management: null });
    getTrailSummaryMock.mockResolvedValue(SUMMARY);

    const { response } = await callRoute(harness);

    expect(response.ok).toHaveBeenCalledWith({ body: SUMMARY });
  });

  it('the summary route passes a countPendingProposals that reads pending alertzero proposals', async () => {
    const harness = setupTrailRoute(registerGetTrailSummaryRoute, { spaceId: 'sec' });
    harness.proposalsService.list.mockResolvedValue({ proposals: [], total: 7 });
    getTrailSummaryMock.mockImplementation(async (_input, { countPendingProposals }) => ({
      ...SUMMARY,
      pendingProposals: await countPendingProposals(),
    }));

    const { response, request } = await callRoute(harness);

    expect(harness.proposalsService.list).toHaveBeenCalledWith(
      {
        status: 'pending',
        origin: 'alertzero',
        size: 1,
        from: 0,
        excludeSuperseded: true,
        excludeExpired: true,
      },
      'sec',
      request
    );
    expect(response.ok).toHaveBeenCalledWith({ body: { ...SUMMARY, pendingProposals: 7 } });
  });

  describe('service errors', () => {
    itMapsServiceErrors(async (error) => {
      const harness = setupTrailRoute(registerGetTrailSummaryRoute);
      getTrailSummaryMock.mockRejectedValue(error);
      const { response } = await callRoute(harness);
      return { response, logger: harness.logger };
    });

    it('maps a failing pending-proposals count to 500 without leaking the message', async () => {
      const harness = setupTrailRoute(registerGetTrailSummaryRoute);
      harness.proposalsService.list.mockRejectedValue(new Error('proposals index exploded'));
      getTrailSummaryMock.mockImplementation(async (_input, { countPendingProposals }) => ({
        ...SUMMARY,
        pendingProposals: await countPendingProposals(),
      }));

      const { response } = await callRoute(harness);

      expect(response.customError).toHaveBeenCalledWith({
        statusCode: 500,
        body: { message: 'Failed to get the trail summary' },
      });
    });
  });
});
