/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../../../common/constants';
import { serverMock, requestContextMock, requestMock } from '../../../routes/__mocks__';
import type {
  MockClients,
  SecuritySolutionRequestHandlerContextMock,
} from '../../../routes/__mocks__/request_context';
import { deleteGapAutoFillSchedulerRoute } from './delete_gap_auto_fill_scheduler_route';
import { getGapAutoFillSchedulerMock, getGapAutoFillSchedulerResponseMock } from './__mocks__';

describe('deleteGapAutoFillSchedulerRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let clients: MockClients;
  let context: SecuritySolutionRequestHandlerContextMock;

  const getRequest = () =>
    requestMock.create({ method: 'delete', path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL });

  beforeEach(() => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    clients.rulesClient.deleteGapAutoFillScheduler.mockResolvedValue(undefined);
    deleteGapAutoFillSchedulerRoute(server.router);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('deletes the scheduler of the current space and returns it', async () => {
    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(response.body).toEqual(getGapAutoFillSchedulerResponseMock());
    expect(clients.rulesClient.deleteGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
    });
  });

  it('derives the scheduler id from the current space', async () => {
    const spaceId = 'other-space';
    context.securitySolution.getSpaceId.mockReturnValue(spaceId);
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ id: `security-solution-gap-auto-fill-scheduler-${spaceId}` })
    );

    await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledWith({
      id: `security-solution-gap-auto-fill-scheduler-${spaceId}`,
    });
    expect(clients.rulesClient.deleteGapAutoFillScheduler).toHaveBeenCalledWith({
      id: `security-solution-gap-auto-fill-scheduler-${spaceId}`,
    });
  });

  it('deletes a disabled scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false })
    );

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.deleteGapAutoFillScheduler).toHaveBeenCalled();
  });

  it('returns 404 when no scheduler exists', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(Boom.notFound('missing'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(404);
    expect(clients.rulesClient.deleteGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 403 without an enterprise license', async () => {
    clients.licensing.license.hasAtLeast.mockReturnValue(false);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(403);
    expect(clients.rulesClient.deleteGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 500 when the rules client throws', async () => {
    clients.rulesClient.deleteGapAutoFillScheduler.mockRejectedValue(new Error('Boom!'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(500);
    expect(response.body).toEqual({ message: 'Boom!', status_code: 500 });
  });
});
