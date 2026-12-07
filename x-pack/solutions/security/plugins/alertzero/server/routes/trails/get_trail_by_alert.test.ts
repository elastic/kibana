/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ApiPrivileges } from '@kbn/core-security-server';
import { httpServerMock } from '@kbn/core-http-server-mocks';
import {
  ALERTZERO_TRAIL_ALERT_URL,
  INTERNAL_API_ACCESS,
  type TrailResolution,
} from '@kbn/alertzero-common';
import { ALERTZERO_API_PRIVILEGE_READ } from '../../../common/constants';
import { findBatchForAlert } from '../../trails/find_batch_for_alert';
import { createFakeManagement } from '../../trails/__fixtures__/fake_trail_deps';
import { createRouteContextMock } from '../route_context.mock';
import { itMapsServiceErrors, setupTrailRoute } from './__fixtures__/trail_route_harness';
import { registerGetTrailByAlertRoute } from './get_trail_by_alert';

jest.mock('../../trails/find_batch_for_alert');

const findBatchForAlertMock = jest.mocked(findBatchForAlert);

const { management } = createFakeManagement();

const callRoute = async (
  harness: ReturnType<typeof setupTrailRoute>,
  {
    params = { alert_id: 'a1' },
    context = createRouteContextMock(),
  }: { params?: Record<string, unknown>; context?: unknown } = {}
) => {
  const response = httpServerMock.createResponseFactory();
  const request = httpServerMock.createKibanaRequest({ params });
  await harness.handler(context, request, response);
  return { response, request };
};

describe('registerGetTrailByAlertRoute', () => {
  beforeEach(() => {
    findBatchForAlertMock.mockReset();
  });

  it('registers GET <url> with access internal, alertzero_read and proposals read', () => {
    const { routeConfig, versionConfig } = setupTrailRoute(registerGetTrailByAlertRoute, {
      management,
    });

    expect(routeConfig.path).toBe(ALERTZERO_TRAIL_ALERT_URL);
    expect(routeConfig.access).toBe(INTERNAL_API_ACCESS);
    expect(routeConfig.security.authz.requiredPrivileges).toEqual([
      ALERTZERO_API_PRIVILEGE_READ,
      ApiPrivileges.read('proposals'),
    ]);
    expect(versionConfig.version).toBe('1');
  });

  describe('validation', () => {
    const { schemas } = setupTrailRoute(registerGetTrailByAlertRoute, { management });

    it('accepts an alert id at the bound and takes no query', () => {
      expect(schemas.params?.validate({ alert_id: 'x'.repeat(128) })).toEqual({
        alert_id: 'x'.repeat(128),
      });
      expect(schemas.query).toBeUndefined();
    });

    it('rejects an alert_id longer than the bound, or empty, with 400', () => {
      expect(() => schemas.params?.validate({ alert_id: 'x'.repeat(129) })).toThrow();
      expect(() => schemas.params?.validate({ alert_id: '' })).toThrow();
      expect(() => schemas.params?.validate({})).toThrow();
    });
  });

  it('returns 404 when the per-space setting is off, without touching any service', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management });

    const { response } = await callRoute(harness, {
      context: createRouteContextMock({ settingEnabled: false }),
    });

    expect(response.notFound).toHaveBeenCalled();
    expect(findBatchForAlertMock).not.toHaveBeenCalled();
    expect(harness.getScopedClient).not.toHaveBeenCalled();
  });

  it('returns 503 when workflows management is unavailable', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management: null });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Workflows management is unavailable' },
    });
    expect(findBatchForAlertMock).not.toHaveBeenCalled();
  });

  it('returns 503 when the proposals plugin is unavailable', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, {
      management,
      proposalsMissing: true,
    });

    const { response } = await callRoute(harness);

    expect(response.customError).toHaveBeenCalledWith({
      statusCode: 503,
      body: { message: 'Proposals is unavailable' },
    });
    expect(findBatchForAlertMock).not.toHaveBeenCalled();
  });

  it('returns the service result as the body, with deps built from the request', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management, spaceId: 'sec' });
    const trail: TrailResolution = {
      kind: 'trail',
      trail: { batchExecutionId: 'batch-9', focusAlertId: 'a1', nodes: [], edges: [] },
    };
    findBatchForAlertMock.mockResolvedValue(trail);

    const { response, request } = await callRoute(harness, { params: { alert_id: 'a1' } });

    expect(response.ok).toHaveBeenCalledWith({ body: trail });
    expect(findBatchForAlertMock).toHaveBeenCalledWith(
      { alertId: 'a1' },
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
  });

  it('returns 200 with kind unavailable for an unresolved alert', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management });
    const unavailable: TrailResolution = { kind: 'unavailable', reason: 'not_triaged' };
    findBatchForAlertMock.mockResolvedValue(unavailable);

    const { response } = await callRoute(harness);

    expect(response.ok).toHaveBeenCalledWith({ body: unavailable });
    expect(response.customError).not.toHaveBeenCalled();
    expect(response.notFound).not.toHaveBeenCalled();
  });

  it('returns 200 with the forbidden resolution as the body, never a 403', async () => {
    const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management });
    const unavailable: TrailResolution = { kind: 'unavailable', reason: 'forbidden' };
    findBatchForAlertMock.mockResolvedValue(unavailable);

    const { response } = await callRoute(harness);

    expect(response.ok).toHaveBeenCalledWith({ body: unavailable });
  });

  describe('service errors', () => {
    itMapsServiceErrors(async (error) => {
      const harness = setupTrailRoute(registerGetTrailByAlertRoute, { management });
      findBatchForAlertMock.mockRejectedValue(error);
      const { response } = await callRoute(harness);
      return { response, logger: harness.logger };
    });
  });
});
