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
    clients.rulesClient.createGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    clients.rulesClient.updateGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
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

  it('derives the scheduler id from the current space', async () => {
    const spaceId = 'other-space';
    context.securitySolution.getSpaceId.mockReturnValue(spaceId);

    await server.inject(
      requestMock.create({
        method: 'put',
        path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
        body: { enabled: true },
        spaceId,
      }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledWith({
      id: `security-solution-gap-auto-fill-scheduler-${spaceId}`,
    });
    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ id: `security-solution-gap-auto-fill-scheduler-${spaceId}` })
    );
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

  it('updates the scheduler when it exists', async () => {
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

  it('sends an unchanged state through alerting, which keeps the task and refreshes its API key', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      request: expect.anything(),
    });
  });

  it('accepts a stored interval or range outside the new bounds when the request does not change it', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ schedule: { interval: '91d' }, gapFillRange: 'now+1d' })
    );

    const response = await server.inject(
      getRequest({ enabled: false, schedule: { interval: '91d' }, gap_fill_range: 'now+1d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false, schedule: { interval: '91d' } })
    );
  });

  it('re-validates stored values when re-enabling a disabled scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false, gapFillRange: 'now+1d' })
    );

    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now+1d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range cannot be in the future');
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('rejects an out-of-bounds value when the request changes it on an existing scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ schedule: { interval: '91d' } })
    );

    const response = await server.inject(
      getRequest({ enabled: false, schedule: { interval: '92d' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('passes through a 409 from alerting when enabling over a task owned by another space', async () => {
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'A task with id "security-solution-gap-auto-fill-scheduler-default" already exists for a gap auto fill scheduler in another space. Use a different scheduler id.'
      )
    );

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(response.body.message).toContain('another space');
  });

  it('returns 400 for a schedule interval under one minute', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: '30s' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('schedule.interval must be at least 1 minute');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for a schedule interval longer than the lookback window', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: '91d' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('schedule.interval cannot exceed 90 days');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid schedule interval', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: 'soon' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toContain('schedule.interval is invalid');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for a gap fill range further back than 90 days', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now-91d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range cannot look back more than 90 days');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for a gap fill range in the future', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now+1d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range cannot be in the future');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for an invalid gap fill range', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'yesterday' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range is invalid');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 403 without an enterprise license', async () => {
    clients.licensing.license.hasAtLeast.mockReturnValue(false);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(403);
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for an oversized schedule interval', async () => {
    const result = server.validate(
      getRequest({ enabled: true, schedule: { interval: 'm'.repeat(101) } })
    );

    expect(result.badRequest).toHaveBeenCalled();
  });

  it('returns 400 when enabled is missing', async () => {
    const result = server.validate(getRequest({}));

    expect(result.badRequest).toHaveBeenCalled();
  });

  it('propagates rules client errors', async () => {
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(Boom.conflict('exists'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(response.body).toEqual({ message: 'exists', status_code: 409 });
  });
});
