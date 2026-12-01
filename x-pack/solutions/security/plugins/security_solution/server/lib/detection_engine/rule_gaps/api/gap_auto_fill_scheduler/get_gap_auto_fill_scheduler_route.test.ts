/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { ProductFeatureKey } from '@kbn/security-solution-features/keys';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../../../common/constants';
import { serverMock, requestContextMock, requestMock } from '../../../routes/__mocks__';
import type {
  MockClients,
  SecuritySolutionRequestHandlerContextMock,
} from '../../../routes/__mocks__/request_context';
import { createProductFeaturesServiceMock } from '../../../../product_features_service/mocks';
import { getGapAutoFillSchedulerRoute } from './get_gap_auto_fill_scheduler_route';
import { getGapAutoFillSchedulerMock, getGapAutoFillSchedulerResponseMock } from './__mocks__';

describe('getGapAutoFillSchedulerRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let clients: MockClients;
  let context: SecuritySolutionRequestHandlerContextMock;

  const getRequest = () =>
    requestMock.create({ method: 'get', path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL });

  beforeEach(() => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    getGapAutoFillSchedulerRoute(server.router);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('returns the scheduler of the current space', async () => {
    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(response.body).toEqual(getGapAutoFillSchedulerResponseMock());
    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
    });
  });

  it('derives the scheduler id from the current space', async () => {
    context.securitySolution.getSpaceId.mockReturnValue('another-space');

    await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-another-space',
    });
  });

  it('returns 404 when no scheduler exists', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(Boom.notFound('missing'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(404);
    expect(response.body).toEqual({
      message: 'Gap auto fill scheduler not found',
      status_code: 404,
    });
  });

  it('returns 403 without an enterprise license', async () => {
    clients.licensing.license.hasAtLeast.mockReturnValue(false);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(403);
    expect(response.body).toEqual({
      message: 'Gap auto fill scheduler requires an Enterprise license',
      status_code: 403,
    });
    expect(clients.rulesClient.getGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 403 when the product feature is disabled', async () => {
    const productFeaturesService = createProductFeaturesServiceMock([
      ProductFeatureKey.detections,
    ]);
    context.securitySolution.getProductFeatureService.mockReturnValue(productFeaturesService);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(403);
    expect(clients.rulesClient.getGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 500 when the rules client throws', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(new Error('Boom!'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(500);
    expect(response.body).toEqual({ message: 'Boom!', status_code: 500 });
  });
});
