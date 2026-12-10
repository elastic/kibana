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
  GAP_AUTO_FILL_SCHEDULER_EMPTY_PATCH_MESSAGE,
  GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE,
} from '../../logic/gap_auto_fill_scheduler';
import { patchGapAutoFillSchedulerRoute } from './patch_gap_auto_fill_scheduler_route';
import { getGapAutoFillSchedulerMock } from './__mocks__';

describe('patchGapAutoFillSchedulerRoute', () => {
  let server: ReturnType<typeof serverMock.create>;
  let clients: MockClients;
  let context: SecuritySolutionRequestHandlerContextMock;

  const getRequest = (body: Record<string, unknown>) =>
    requestMock.create({
      method: 'patch',
      path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
      body,
    });

  const securityManaged = {
    id: 'security-solution-gap-auto-fill-scheduler-default',
    name: 'Security Solution Gap Auto Fill Scheduler',
    scope: ['security_solution'],
    ruleTypes: getGapAutoFillSchedulerRuleTypes(),
  };

  const customized = {
    schedule: { interval: '10m' },
    gapFillRange: 'now-7d',
    excludedReasons: [],
  };
  // The backfill limits are not part of the public API: the Security values are written back
  // even when the stored scheduler carries others (set through the internal alerting API)
  const securityLimits = { maxBackfills: 100, numRetries: 3 };
  const internalLimits = { maxBackfills: 25, numRetries: 5 };

  beforeEach(() => {
    server = serverMock.create();
    ({ clients, context } = requestContextMock.createTools());
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: true, ...customized, ...internalLimits })
    );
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
    patchGapAutoFillSchedulerRoute(server.router);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('disables a customized scheduler with only `enabled`, keeping every stored setting', async () => {
    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      ...securityManaged,
      ...securityLimits,
      ...customized,
      enabled: false,
      request: expect.anything(),
    });
    expect(response.body).toEqual(
      expect.objectContaining({
        enabled: false,
        schedule: { interval: '10m' },
        gap_fill_range: 'now-7d',
        max_backfills: 100,
        num_retries: 3,
        excluded_reasons: [],
      })
    );
  });

  it('changes only the fields the request sets, including leaving `enabled` alone', async () => {
    await server.inject(
      getRequest({ schedule: { interval: '30m' }, excluded_reasons: ['rule_disabled'] }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      ...securityManaged,
      ...securityLimits,
      ...customized,
      enabled: true,
      schedule: { interval: '30m' },
      excludedReasons: ['rule_disabled'],
      request: expect.anything(),
    });
  });

  it('returns 404 and writes nothing when the space has no scheduler', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockRejectedValue(Boom.notFound('missing'));

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(404);
    expect(response.body).toEqual({
      message: 'Gap auto fill scheduler not found',
      status_code: 404,
    });
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 and writes nothing when the body sets no parameter', async () => {
    const response = await server.inject(
      getRequest({}),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_EMPTY_PATCH_MESSAGE);
    expect(clients.rulesClient.getGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('rejects the Security-managed id, name, scope and rule types as unknown properties', async () => {
    const result = server.validate(
      getRequest({
        enabled: true,
        id: 'custom-id',
        name: 'custom name',
        scope: ['custom'],
        rule_types: [{ type: 'custom', consumer: 'custom' }],
      })
    );

    expect(result.badRequest).toHaveBeenCalled();
  });

  it('writes back the Security name, scope and rule types', async () => {
    await server.inject(getRequest({ enabled: true }), requestContextMock.convertContext(context));

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining(securityManaged)
    );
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

  it('rejects an out-of-bounds value when the request sets it', async () => {
    const response = await server.inject(
      getRequest({ schedule: { interval: '92d' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('schedule.interval cannot exceed 90 days');
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for a gap fill range of now, which would look back zero seconds', async () => {
    const response = await server.inject(
      getRequest({ gap_fill_range: 'now' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range must be in the past');
  });

  it('deduplicates excluded_reasons', async () => {
    await server.inject(
      getRequest({ excluded_reasons: ['rule_disabled', 'rule_disabled'] }),
      requestContextMock.convertContext(context)
    );

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ excludedReasons: ['rule_disabled'] })
    );
  });

  it('returns 409 with recovery guidance when enabling over a task owned by a same-id scheduler in another space', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false })
    );
    clients.rulesClient.updateGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict(
        'Failed to update gap auto fill scheduler by id: security-solution-gap-auto-fill-scheduler-default: A task with id "security-solution-gap-auto-fill-scheduler-default" already exists for a gap auto fill scheduler in another space. Use a different scheduler id.'
      )
    );

    const response = await server.inject(
      getRequest({ enabled: true }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_TASK_CONFLICT_MESSAGE);
  });

  it('returns 409 and re-applies the winning state when a concurrent update overtakes this one', async () => {
    const winner = getGapAutoFillSchedulerMock({ enabled: false, schedule: { interval: '7m' } });
    clients.rulesClient.updateGapAutoFillScheduler.mockResolvedValue(winner);

    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: '1m' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledTimes(2);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false, schedule: { interval: '7m' } })
    );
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

    const response = await server.inject(
      getRequest({ gap_fill_range: 'now-3d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body.message).toEqual(GAP_AUTO_FILL_SCHEDULER_CONCURRENT_WRITE_MESSAGE);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledTimes(2);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('returns 403 without an enterprise license', async () => {
    clients.licensing.license.hasAtLeast.mockReturnValue(false);

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(403);
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('returns 400 for an unknown property, even next to a real one', async () => {
    for (const body of [
      { enabled: true, gapFillRange: 'now-7d' },
      { max_backfills: 1, num_retries: 10 },
      { schedule: { interval: '5m', unit: 'm' } },
    ]) {
      expect(server.validate(getRequest(body)).badRequest).toHaveBeenCalled();
    }
  });

  it('returns 400 for an empty schedule object', async () => {
    expect(server.validate(getRequest({ schedule: {} })).badRequest).toHaveBeenCalled();
  });

  it('returns 400 for an oversized schedule interval', async () => {
    const result = server.validate(getRequest({ schedule: { interval: 'm'.repeat(101) } }));

    expect(result.badRequest).toHaveBeenCalled();
  });

  it('propagates rules client errors', async () => {
    clients.rulesClient.updateGapAutoFillScheduler.mockRejectedValue(
      Boom.conflict('unrelated conflict')
    );

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(409);
    expect(response.body).toEqual({ message: 'unrelated conflict', status_code: 409 });
  });
});
