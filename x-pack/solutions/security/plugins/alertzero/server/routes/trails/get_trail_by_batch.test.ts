/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApiPrivileges } from '@kbn/core-security-server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import {
  ALERTZERO_TRAIL_BATCH_URL,
  INTERNAL_API_ACCESS,
  type TrailResolution,
} from '@kbn/alertzero-common';
import { ALERTZERO_API_PRIVILEGE_READ } from '../../../common/constants';
import { resolveTrail } from '../../trails/resolve_trail';
import { createFakeManagement } from '../../trails/__fixtures__/fake_trail_deps';
import { createRouteContextMock } from '../route_context.mock';
import { itMapsServiceErrors, setupTrailRoute } from './__fixtures__/trail_route_harness';
import { registerGetTrailByBatchRoute } from './get_trail_by_batch';

jest.mock('../../trails/resolve_trail');

const resolveTrailMock = jest.mocked(resolveTrail);

const { management } = createFakeManagement();

const TRAIL: TrailResolution = {
  kind: 'trail',
  trail: { batchExecutionId: 'batch-1', focusAlertId: 'a1', nodes: [], edges: [] },
};

const callRoute = async (
  harness: ReturnType<typeof setupTrailRoute>,
  {
    params = { batch_execution_id: 'batch-1' },
    query = {},
    context = createRouteContextMock(),
  }: { params?: Record<string, unknown>; query?: Record<string, unknown>; context?: unknown } = {}
) => {
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest({ params, query });
  await harness.handler(context, request, response);
  return { response, request };
};

describe('registerGetTrailByBatchRoute', () => {
  beforeEach(() => {
    resolveTrailMock.mockReset();
  });

  it('registers GET <url> with access internal, alertzero_read and proposals read', () => {
    const { routeConfig, versionConfig } = setupTrailRoute(registerGetTrailByBatchRoute, {
      management,
    });

    expect(routeConfig.path).toBe(ALERTZERO_TRAIL_BATCH_URL);
    expect(routeConfig.access).toBe(INTERNAL_API_ACCESS);
    expect(routeConfig.security.authz.requiredPrivileges).toEqual([
      ALERTZERO_API_PRIVILEGE_READ,
      ApiPrivileges.read('proposals'),
    ]);
    expect(versionConfig.version).toBe('1');
  });

  describe('validation', () => {
    const { schemas } = setupTrailRoute(registerGetTrailByBatchRoute, { management });
    const tooLong = 'x'.repeat(129);

    it('accepts a batch execution id and an optional focusAlertId at the bound', () => {
      expect(schemas.params?.validate({ batch_execution_id: 'x'.repeat(128) })).toEqual({
        batch_execution_id: 'x'.repeat(128),
      });
      expect(schemas.query?.validate({})).toEqual({});
      expect(schemas.query?.validate({ focusAlertId: 'a1' })).toEqual({ focusAlertId: 'a1' });
    });

    it('rejects a batch_execution_id longer than the bound, or empty, with 400', () => {
      expect(() => schemas.params?.validate({ batch_execution_id: tooLong })).toThrow();
      expect(() => schemas.params?.validate({ batch_execution_id: '' })).toThrow();
      expect(() => schemas.params?.validate({})).toThrow();
    });

    it('rejects a focusAlertId longer than the bound with 400', () => {
      expect(() => schemas.query?.validate({ focusAlertId: tooLong })).toThrow();
    });
  });

  it('returns 404 when the per-space setting is off, without touching any service', async () => {
    const harness = setupTrailRoute(registerGetTrailByBatchRoute, { management });

    const { response } = await callRoute(harness, {
      context: createRouteContextMock({ settingEnabled: false }),
    });

    expect(response.notFound).toHaveBeenCalled();
    expect(resolveTrailMock).not.toHaveBeenCalled();
    expect(harness.getScopedClient).not.toHaveBeenCalled();
  });

  it('returns 503 when workflows management is unavailable', async () => {
    const harness = setupTrailRoute(registerGetTrailByBatchRoute, { management: null });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Workflows management is unavailable' },
    });
    expect(resolveTrailMock).not.toHaveBeenCalled();
  });

  it('returns 503 when the proposals plugin is unavailable', async () => {
    const harness = setupTrailRoute(registerGetTrailByBatchRoute, {
      management,
      proposalsMissing: true,
    });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Proposals is unavailable' },
    });
    expect(resolveTrailMock).not.toHaveBeenCalled();
  });

  it('returns the service result as the body, with deps built from the request', async () => {
    const harness = setupTrailRoute(registerGetTrailByBatchRoute, { management, spaceId: 'sec' });
    harness.proposalsService.getLatestRevisions.mockResolvedValue(new Map());
    resolveTrailMock.mockResolvedValue(TRAIL);

    const { response, request } = await callRoute(harness, { query: { focusAlertId: 'a1' } });

    expect(response.ok).toHaveBeenCalledWith({ body: TRAIL });
    expect(resolveTrailMock).toHaveBeenCalledWith(
      { batchExecutionId: 'batch-1', focusAlertId: 'a1' },
      {
        management,
        esClient: harness.esClient,
        conversations: harness.conversations,
        getLatestRevisions: expect.any(Function),
        spaceId: 'sec',
        request,
        logger: harness.logger,
      }
    );
    expect(harness.asScoped).toHaveBeenCalledWith(request, { projectRouting: 'space' });
    expect(harness.getScopedClient).toHaveBeenCalledWith({ request });

    const [, { getLatestRevisions }] = resolveTrailMock.mock.calls[0];
    await getLatestRevisions(['r1'], 'sec');
    expect(harness.proposalsService.getLatestRevisions).toHaveBeenCalledWith(['r1'], 'sec');
  });

  it('returns 200 with the not_found resolution as the body, never a 404', async () => {
    const harness = setupTrailRoute(registerGetTrailByBatchRoute, { management });
    const unavailable: TrailResolution = { kind: 'unavailable', reason: 'not_found' };
    resolveTrailMock.mockResolvedValue(unavailable);

    const { response } = await callRoute(harness);

    expect(response.ok).toHaveBeenCalledWith({ body: unavailable });
    expect(response.customError).not.toHaveBeenCalled();
    expect(response.notFound).not.toHaveBeenCalled();
  });

  describe('service errors', () => {
    itMapsServiceErrors(async (error) => {
      const harness = setupTrailRoute(registerGetTrailByBatchRoute, { management });
      resolveTrailMock.mockRejectedValue(error);
      const { response } = await callRoute(harness);
      return { response, logger: harness.logger };
    });
  });
});
