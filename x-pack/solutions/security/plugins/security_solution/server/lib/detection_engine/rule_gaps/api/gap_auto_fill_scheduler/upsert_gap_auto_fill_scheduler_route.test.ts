/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL } from '../../../../../../common/constants';
import { getGapAutoFillSchedulerRuleTypes } from '../../../../../../common/detection_engine/rule_gaps/constants';
import { serverMock, requestContextMock, requestMock } from '../../../routes/__mocks__';
import type {
  MockClients,
  SecuritySolutionRequestHandlerContextMock,
} from '../../../routes/__mocks__/request_context';
import { upsertGapAutoFillSchedulerRoute } from './upsert_gap_auto_fill_scheduler_route';
import { getGapAutoFillSchedulerMock, getGapAutoFillSchedulerResponseMock } from './__mocks__';

describe('upsertGapAutoFillSchedulerRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let clients: MockClients;
  let context: SecuritySolutionRequestHandlerContextMock;

  const getRequest = (body: Record<string, unknown> = { enabled: true }) =>
    requestMock.create({
      method: 'put',
      path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
      body,
    });

  const expectedDefaults = {
    name: 'Security Solution Gap Auto Fill Scheduler',
    enabled: true,
    schedule: { interval: '2m' },
    gapFillRange: 'now-90d',
    maxBackfills: 100,
    numRetries: 3,
    scope: ['security_solution'],
    ruleTypes: getGapAutoFillSchedulerRuleTypes(),
    excludedReasons: ['rule_disabled'],
  };

  beforeEach(() => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(Boom.notFound('missing'));
    clients.rulesClient.createGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock()
    );
    clients.rulesClient.updateGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock()
    );
    upsertGapAutoFillSchedulerRoute(server.router);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('creates the scheduler with Security defaults when none exists', async () => {
    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(response.body).toEqual(getGapAutoFillSchedulerResponseMock());
    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      request: expect.anything(),
    });
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('ignores caller-provided id, name, scope and rule_types', async () => {
    await server.inject(
      getRequest({
        enabled: true,
        id: 'custom-id',
        name: 'custom name',
        scope: ['custom'],
        rule_types: [{ type: 'custom', consumer: 'custom' }],
      }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      request: expect.anything(),
    });
  });

  it('applies caller-provided optional fields', async () => {
    await server.inject(
      getRequest({
        enabled: false,
        schedule: { interval: '5m' },
        gap_fill_range: 'now-7d',
        max_backfills: 10,
        num_retries: 5,
        excluded_reasons: [],
      }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      enabled: false,
      schedule: { interval: '5m' },
      gapFillRange: 'now-7d',
      maxBackfills: 10,
      numRetries: 5,
      excludedReasons: [],
      request: expect.anything(),
    });
  });

  it('updates the scheduler when it exists and the requested state differs', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: true })
    );

    await server.inject(getRequest({ enabled: false }), requestContextMock.convertContext(context));

    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      enabled: false,
      request: expect.anything(),
    });
  });

  it('leaves the scheduler untouched when the requested state matches', async () => {
    const existing = getGapAutoFillSchedulerMock({ updatedAt: '2026-02-02T00:00:00.000Z' });
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(existing);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(response.body.updated_at).toEqual('2026-02-02T00:00:00.000Z');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 when enabled is missing', async () => {
    const result = server.validate(getRequest({}));

    expect(result.badRequest).toHaveBeenCalled();
  });

  it('returns 403 without an enterprise license', async () => {
    clients.licensing.license.hasAtLeast.mockReturnValue(false);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(403);
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('propagates rules client errors', async () => {
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(Boom.conflict('exists'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(response.body).toEqual({ message: 'exists', status_code: 409 });
  });
});
