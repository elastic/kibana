/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Boom from '@hapi/boom';
import { SavedObjectsErrorHelpers } from '@kbn/core/server';
import { savedObjectsClientMock } from '@kbn/core/server/mocks';
import { SECURITY_EXTENSION_ID } from '@kbn/core-saved-objects-server';
import { taskManagerMock } from '@kbn/task-manager-plugin/server/mocks';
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
  let taskManager: ReturnType<typeof taskManagerMock.createStart>;
  let backfillSavedObjectsClient: ReturnType<typeof savedObjectsClientMock.create>;
  let getScopedClient: jest.Mock;

  const schedulerTask = (spaceId = 'default', interval = '2m') =>
    taskManagerMock.createTask({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      schedule: { interval },
      params: { configId: 'security-solution-gap-auto-fill-scheduler-default', spaceId },
    });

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
    backfillSavedObjectsClient = savedObjectsClientMock.create();
    backfillSavedObjectsClient.find.mockResolvedValue({
      page: 1,
      per_page: 0,
      total: 0,
      saved_objects: [],
    });
    taskManager = taskManagerMock.createStart();
    taskManager.get.mockRejectedValue(
      SavedObjectsErrorHelpers.createGenericNotFoundError('task', 'missing')
    );
    getScopedClient = jest.fn().mockReturnValue(backfillSavedObjectsClient);
    upsertGapAutoFillSchedulerRoute(
      server.router,
      jest.fn().mockResolvedValue([{ savedObjects: { getScopedClient } }, { taskManager }])
    );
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

  it('leaves the scheduler untouched when the requested state matches and its task exists', async () => {
    const existing = getGapAutoFillSchedulerMock({ updatedAt: '2026-02-02T00:00:00.000Z' });
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(existing);
    taskManager.get.mockResolvedValue(schedulerTask());

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(response.body.updated_at).toEqual('2026-02-02T00:00:00.000Z');
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('leaves a disabled scheduler untouched when the state matches, its task is gone and no backfills remain', async () => {
    const spaceId = 'other-space';
    const schedulerId = `security-solution-gap-auto-fill-scheduler-${spaceId}`;
    context.securitySolution.getSpaceId.mockReturnValue(spaceId);
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({
        id: schedulerId,
        enabled: false,
        updatedAt: '2026-02-02T00:00:00.000Z',
      })
    );

    const response = await server.inject(
      requestMock.create({
        method: 'put',
        path: DETECTION_ENGINE_GAP_AUTO_FILL_SCHEDULER_URL,
        body: { enabled: false },
        spaceId,
      }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(response.body.updated_at).toEqual('2026-02-02T00:00:00.000Z');
    expect(clients.rulesClient.getGapAutoFillScheduler).toHaveBeenCalledWith({ id: schedulerId });
    // The count must see every backfill of the request's space, including those for rule types
    // the caller cannot read: no security extension, hidden alerting type included, and the
    // request carrying the non-default space, which is what core scopes the client by.
    expect(getScopedClient).toHaveBeenCalledTimes(1);
    expect(getScopedClient).toHaveBeenCalledWith(expect.objectContaining({ spaceId }), {
      excludedExtensions: [SECURITY_EXTENSION_ID],
      includedHiddenTypes: ['ad_hoc_run_params'],
    });
    expect(backfillSavedObjectsClient.find).toHaveBeenCalledWith({
      type: 'ad_hoc_run_params',
      perPage: 0,
      filter: `ad_hoc_run_params.attributes.initiatorId: "${schedulerId}"`,
    });
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
  });

  it('re-runs the disable through alerting when backfills it initiated remain, so a failed cleanup is retried', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false })
    );
    backfillSavedObjectsClient.find.mockResolvedValue({
      page: 1,
      per_page: 0,
      total: 1,
      saved_objects: [],
    });

    const response = await server.inject(
      getRequest({ enabled: false }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('accepts a stored interval or range outside the new bounds when the request does not change it', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ schedule: { interval: '91d' }, gapFillRange: 'now+1d' })
    );
    taskManager.get.mockResolvedValue(schedulerTask('default', '91d'));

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

  it('reschedules an enabled scheduler whose task runs on a stale interval even when the state matches', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());
    taskManager.get.mockResolvedValue(schedulerTask('default', '5m'));

    await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      request: expect.anything(),
    });
  });

  it('reschedules an enabled scheduler whose task is missing even when the state matches', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(getGapAutoFillSchedulerMock());

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(200);
    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith({
      id: 'security-solution-gap-auto-fill-scheduler-default',
      ...expectedDefaults,
      request: expect.anything(),
    });
  });

  it('removes a leftover task of a disabled scheduler even when the state matches', async () => {
    clients.rulesClient.getGapAutoFillScheduler.mockResolvedValue(
      getGapAutoFillSchedulerMock({ enabled: false })
    );
    taskManager.get.mockResolvedValue(schedulerTask());

    await server.inject(getRequest({ enabled: false }), requestContextMock.convertContext(context));

    expect(clients.rulesClient.updateGapAutoFillScheduler).toHaveBeenCalledWith(
      expect.objectContaining({ enabled: false })
    );
  });

  it('returns 409 when the task is owned by a scheduler in another space', async () => {
    taskManager.get.mockResolvedValue(schedulerTask('other-space'));

    const response = await server.inject(getRequest(), requestContextMock.convertContext(context));

    expect(response.status).toEqual(409);
    expect(clients.rulesClient.createGapAutoFillScheduler).not.toHaveBeenCalled();
    expect(clients.rulesClient.updateGapAutoFillScheduler).not.toHaveBeenCalled();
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
  });

  it('returns 400 for a gap fill range in the future', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now+1d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range cannot be in the future');
  });

  it('returns 400 for an invalid schedule interval', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, schedule: { interval: 'soon' } }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toContain('schedule.interval is invalid');
  });

  it('returns 400 for an invalid gap fill range', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'yesterday' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range is invalid');
  });

  it('returns 400 for a gap fill range looking back more than 90 days', async () => {
    const response = await server.inject(
      getRequest({ enabled: true, gap_fill_range: 'now-91d' }),
      requestContextMock.convertContext(context)
    );

    expect(response.status).toEqual(400);
    expect(response.body.message).toEqual('gap_fill_range cannot look back more than 90 days');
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
