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
import {
  GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE,
  GAP_AUTO_FILL_SCHEDULER_RULE_TYPES_CONFLICT_MESSAGE,
  GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE,
} from '../../logic/gap_auto_fill_scheduler';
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

  const customized = {
    schedule: { interval: '10m' },
    gapFillRange: 'now-7d',
    maxBackfills: 25,
    numRetries: 5,
    excludedReasons: [],
  };

  beforeEach(() => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(Boom.notFound('missing'));
    clients.rulesClient.createGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    // Alerting returns the scheduler as stored after the write; echo the written attributes
    clients.rulesClient.updateGapAutoFillScheduler.mockImplementation(async (params) =>
      getGapAutoFillSchedulerMock({
        enabled: params.enabled,
        schedule: params.schedule,
        gapFillRange: params.gapFillRange,
        maxBackfills: params.maxBackfills,
        numRetries: params.numRetries,
        excludedReasons: params.excludedReasons,
      })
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

  it('applies caller-provided optional fields on create', async () => {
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

  it('disables a customized scheduler with only `enabled`, keeping every stored setting', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: true, ...customized })
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      ...customized,
      enabled: false,
      request: expect.anything(),
    });
    expect(response.body).toEqual(
      expect.objectContaining({
        enabled: false,
        schedule: { interval: '10m' },
        gap_fill_range: 'now-7d',
        max_backfills: 25,
        num_retries: 5,
        excluded_reasons: [],
      })
    );
  });

  it('changes only the fields the request sets on an existing scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: true, ...customized })
    );

    await server.inject(
      getRequest({
        enabled: true,
        schedule: { interval: '30m' },
        excluded_reasons: ['rule_disabled'],
      }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      ...customized,
      schedule: { interval: '30m' },
      excludedReasons: ['rule_disabled'],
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

  it('keeps a stored interval or range outside the bounds when the request does not set it', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ schedule: { interval: '91d' }, gapFillRange: 'now+1d' })
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: false,
        schedule: { interval: '91d' },
        gapFillRange: 'now+1d',
      })
    );
  });

  it('re-validates stored values when re-enabling a disabled scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false, gapFillRange: 'now+1d' })
    );

    const response = await server.inject(
      getRequest({ enabled: true }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range must be in the past');
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('rejects an out-of-bounds value when the request sets it on an existing scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ schedule: { interval: '91d' } })
    );

    const response = await server.inject(
      getRequest({ enabled: false, schedule: { interval: '92d' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('schedule.interval cannot exceed 90 days');
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 409 with recovery guidance when another scheduler in the space covers Security rule types', async () => {
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'Failed to create gap auto fill scheduler: A gap auto fill scheduler already exists for at least one of the specified (rule type, consumer) pairs'
      )
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_RULE_TYPES_CONFLICT_MESSAGE);
  });

  it('returns 409 with recovery guidance when creating over a task owned by a same-id scheduler in another space', async () => {
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'Failed to create gap auto fill scheduler: A task with id "security-solution-gap-auto-fill-scheduler-default" already exists for a gap auto fill scheduler in another space. Use a different scheduler id.'
      )
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE);
  });

  it('returns 409 with recovery guidance when enabling an existing scheduler over a task owned by another space', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false })
    );
    clients.rulesClient.updateGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'Failed to update gap auto fill scheduler by id: security-solution-gap-auto-fill-scheduler-default: A task with id "security-solution-gap-auto-fill-scheduler-default" already exists for a gap auto fill scheduler in another space. Use a different scheduler id.'
      )
    );

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE);
  });

  it('runs concurrent writes to the same space one at a time, so each sees the previous result', async () => {
    let releaseCreate: () => void = () => {};
    clients.rulesClient.createGapAutoFillScheduler.mockImplementation(
      () =>
        new Promise((resolve) => {
          releaseCreate = () => resolve(getGapAutoFillSchedulerMock());
        })
    );
    clients.rulesClient.getGapAutoFillScheduler
      .mockRejectedValueOnce(Boom.notFound('missing'))
      .mockResolvedValue(getGapAutoFillSchedulerMock());

    const first = server.inject(
      getRequest({ enabled: true }),
      requestContextMock.convertContext(context)
    );
    const second = server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );
    await new Promise((resolve) => setImmediate(resolve));

    // The second write has not even looked the scheduler up while the first is in flight
    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledTimes(1);
    releaseCreate();

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(firstResponse.status).toEqual(200);
    expect(secondResponse.status).toEqual(200);
    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledTimes(1);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('returns 409 when a concurrent request created the scheduler first', async () => {
    clients.rulesClient.getGapAutoFillScheduler
      .mockRejectedValueOnce(Boom.notFound('missing'))
      .mockResolvedValueOnce(getGapAutoFillSchedulerMock());
    clients.rulesClient.createGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'Failed to create gap auto fill scheduler: [gap-auto-fill-scheduler:security-solution-gap-auto-fill-scheduler-default]: version conflict, document already exists'
      )
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 409 and re-applies the winning state when a concurrent update overtakes this one', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    // The write landed, but the scheduler read back after it reflects a concurrent disable with
    // a different interval; this request's enable may have scheduled a task after that disable
    const winner = getGapAutoFillSchedulerMock({ enabled: false, schedule: { interval: '7m' } });
    clients.rulesClient.updateGapAutoFillScheduler.mockResolvedValue(winner);

    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: '1m' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledTimes(2);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenLastCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      enabled: false,
      schedule: { interval: '7m' },
      request: expect.anything(),
    });
  });

  it('returns 409 and re-applies the stored state when task manager reports a concurrent task update', async () => {
    const stored = getGapAutoFillSchedulerMock({ enabled: false });
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(stored);
    clients.rulesClient.updateGapAutoFillScheduler
      .mockRejectedValueOnce(
        Boom.conflict(
          'Failed to update gap auto fill scheduler by id: security-solution-gap-auto-fill-scheduler-default: The API key of task "security-solution-gap-auto-fill-scheduler-default" could not be regenerated because the task was updated concurrently; retry'
        )
      )
      .mockResolvedValueOnce(stored);

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledTimes(2);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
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

  it('deduplicates excluded_reasons', async () => {
    await server.inject(
      getRequest({ enabled: true, excluded_reasons: ['rule_disabled', 'rule_disabled'] }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.createGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ excludedReasons: ['rule_disabled'] })
    );
  });

  it('returns 400 for a gap fill range of now, which would look back zero seconds', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range must be in the past');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for a gap fill range in the future', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now+1d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range must be in the past');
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
