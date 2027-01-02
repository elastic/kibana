/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggerMock } from '@kbn/logging-mocks';
import type { InvestigationNotificationDestination } from '../../../common';
import type { NotifiableInvestigation, NotificationExecution } from './notification_delivery';
import { MISSING_NOTIFICATION_THREAD } from './notification_routing';
import type { NotificationPhase } from './notification_routing';
import { deliverInvestigationNotifications } from './deliver_investigation_notifications';
import { createRoutingTestContext, getTestIsomerRuntime } from './notification_routing.mock';
import { getSlackDeliveryStatus } from './slack_delivery_status';

const destination = {
  type: 'slack',
  connector_id: 'saved-slack',
  params: { channel: '#alerts' },
  automation_id: 'automation-1',
  automation_name: 'CPU alerts',
};
const investigation: NotifiableInvestigation = {
  investigation_id: 'inv-1',
  title: 'CPU saturation',
  summary: 'CPU was saturated',
  recommendations: [{ title: 'Scale the service' }],
};
const setup = (spaceId = 'default', subject: NotifiableInvestigation = investigation) => {
  const context = createRoutingTestContext(spaceId);
  const controller = new AbortController();
  const execute = jest.fn(async (_execution: NotificationExecution) => ({
    actionId: 'saved-slack',
    status: 'ok' as const,
    data: { ts: '1.000001', channel: 'C123' },
  }));
  const getExecute = jest.fn(async () => execute);
  const logger = loggerMock.create();
  const send = (
    phase: NotificationPhase,
    executionId = 'exec-1',
    destinations: InvestigationNotificationDestination[] = [destination],
    signal = controller.signal
  ) =>
    deliverInvestigationNotifications({
      investigation: subject,
      executionId,
      workflowId: 'system-nightshift-investigation',
      phase,
      notificationDestinations: destinations,
      reason: 'Agent failed',
      investigationUrl: 'https://kibana.example/app/nightshift',
      routingClient: context.client,
      getExecute,
      getIsomerRuntime: getTestIsomerRuntime,
      signal,
      logger,
    });
  return { ...context, controller, execute, getExecute, logger, send };
};

describe('investigation notification lifecycle', () => {
  it.each(['started', 'failed'] as const)(
    'does not deliver %s over a terminal phase written by a newer version',
    async (phase) => {
      const { client, storage, send, execute, getExecute } = setup();
      const routing = await client.initialize('exec-1', 'system-nightshift-investigation', [
        destination,
      ]);
      storage.put(client.id, {
        ...routing,
        executions: routing.executions.map((entry) => ({
          ...entry,
          terminal_phase: 'cancelled',
          lifecycle_claim_id: 'newer-claim',
        })),
      });

      expect(await send(phase)).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
      expect(execute).not.toHaveBeenCalled();
      expect(getExecute).not.toHaveBeenCalled();
      expect((await client.get())?.executions[0]).toMatchObject({
        terminal_phase: 'cancelled',
        lifecycle_claim_id: 'newer-claim',
      });
    }
  );

  it.each(['started', 'paused'])(
    'preserves unfamiliar root outcomes for %s and blocks duplicate roots',
    async (phase) => {
      const { client, storage, send, execute } = setup();
      const routing = await client.initialize('exec-1', 'system-nightshift-investigation', [
        destination,
      ]);
      const attempt = {
        execution_id: 'exec-1',
        destination_id: routing.destinations[0].id,
        phase,
        attempt_id: 'newer-attempt',
        status: 'pending_confirmation',
        attempted_at: '2026-11-04T10:00:00.000Z',
        creates_root: true,
      };
      storage.put(client.id, { ...routing, attempts: [attempt] });

      expect(await send('started')).toEqual({
        sent: 0,
        failed: phase === 'started' ? 0 : 1,
        unconfirmed: phase === 'started' ? 1 : 0,
      });
      expect(await send('started', 'exec-2')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
      expect(execute).not.toHaveBeenCalled();
      expect((await client.get())?.attempts).toContainEqual(attempt);
    }
  );

  it.each(['completed', 'failed', 'timed_out'] as const)(
    'posts a started root and edits it for %s',
    async (terminalPhase) => {
      const { send, execute, client } = setup();
      expect(await send('started')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
      expect(execute.mock.calls[0][0]).toMatchObject({
        actionId: 'saved-slack',
        params: { subActionParams: { channel: '#alerts' } },
      });
      expect(execute.mock.calls[0][0].params.subActionParams).not.toHaveProperty('threadTs');
      expect(await send(terminalPhase)).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
      expect(execute.mock.calls[1][0]).toMatchObject({
        params: {
          subAction: 'updateMessage',
          subActionParams: { channel: 'C123', messageTs: '1.000001' },
        },
      });
      const routing = await client.get();
      expect(routing?.destinations[0].params).toEqual({ channel: '#alerts' });
      expect(routing?.destinations[0].thread).toEqual({ channel: 'C123', thread_ts: '1.000001' });
      expect(routing?.executions[0].terminal_phase).toBe(terminalPhase);
      expect(routing?.attempts).toHaveLength(2);
    }
  );

  it('creates one early timeout root and suppresses replay', async () => {
    const { send, execute, client } = setup();
    await send('timed_out');
    await send('timed_out');
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0].params).toMatchObject({
      subAction: 'sendMessage',
      subActionParams: { text: expect.stringContaining('Investigation timed out') },
    });
    expect((await client.get())?.executions[0].terminal_phase).toBe('timed_out');
  });

  it('claims lifecycle emission once under concurrent reconciliation', async () => {
    const { client } = setup();
    await client.initialize('exec-1', 'system-nightshift-investigation', []);
    await client.selectTerminalPhase('exec-1', 'timed_out');
    const claims = await Promise.all([
      client.claimTerminalLifecycle('exec-1', 'timed_out', 'claim-a'),
      client.claimTerminalLifecycle('exec-1', 'timed_out', 'claim-b'),
    ]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });

  it('later executions leave the root alone until they finish, even without new destination inputs', async () => {
    const { send, execute } = setup();
    await send('started');
    await send('completed');
    expect(await send('started', 'exec-2', [])).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
    await send('completed', 'exec-2', []);
    expect(execute).toHaveBeenCalledTimes(3);
    for (const index of [1, 2])
      expect(execute.mock.calls[index][0].params).toMatchObject({
        subAction: 'updateMessage',
        subActionParams: { channel: 'C123', messageTs: '1.000001' },
      });
  });

  describe('under a caller-named parent message', () => {
    const input = { ...destination, params: { channel: '#alerts', thread_ts: '0.000001' } };

    it.each(['completed', 'failed'] as const)(
      'posts the started reply there and edits it for %s',
      async (terminalPhase) => {
        const { send, execute, client } = setup();
        await send('started', 'exec-1', [input]);
        await send(terminalPhase, 'exec-1', [input]);
        expect(execute.mock.calls[0][0].params).toMatchObject({
          subAction: 'sendMessage',
          subActionParams: { threadTs: '0.000001', blocks: expect.any(Array) },
        });
        expect(execute.mock.calls[1][0].params).toEqual({
          subAction: 'updateMessage',
          subActionParams: {
            channel: 'C123',
            messageTs: '1.000001',
            text: expect.any(String),
            blocks: expect.any(Array),
          },
        });
        expect((await client.get())?.destinations[0].thread?.thread_ts).toBe('0.000001');
      }
    );

    it('replies under the parent again in a later execution that asks for it', async () => {
      const { send, execute } = setup();
      await send('started', 'exec-1', [input]);
      await send('completed', 'exec-1', [input]);
      await send('started', 'exec-2', [input]);
      expect(execute.mock.calls[2][0].params).toMatchObject({
        subAction: 'sendMessage',
        subActionParams: { threadTs: '0.000001' },
      });
    });

    it('retries without blocks when Slack rejects the blocks', async () => {
      const { send, execute, client } = setup();
      execute.mockResolvedValueOnce({ status: 'error', message: 'invalid_blocks' } as never);
      expect(await send('started', 'exec-1', [input])).toEqual({
        sent: 1,
        failed: 0,
        unconfirmed: 0,
      });
      expect(execute).toHaveBeenCalledTimes(2);
      expect(execute.mock.calls[1][0].params.subActionParams).not.toHaveProperty('blocks');
      expect((await client.get())?.attempts[0]).toMatchObject({
        status: 'sent',
        message_ts: '1.000001',
      });
    });

    it.each([[1], [2]])('retries a chart message after %i rejection(s)', async (rejections) => {
      const { send, execute } = setup('default', {
        ...investigation,
        impact: {
          summary: 'Checkout errors for 12% of users.',
          chart: {
            type: 'line',
            title: 'Checkout error rate',
            x_axis: { type: 'time' },
            y_axis: { unit: 'percent' },
            series: [
              {
                name: 'checkout',
                points: [
                  { x: '2026-11-03T14:00:00Z', y: 1 },
                  { x: '2026-11-03T14:05:00Z', y: 12 },
                ],
              },
            ],
          },
        },
      });
      const blocksOf = (call: number) =>
        (execute.mock.calls[call][0].params.subActionParams as { blocks: Array<{ type: string }> })
          .blocks;
      await send('started', 'exec-1', [input]);
      for (let i = 0; i < rejections; i++) {
        execute.mockResolvedValueOnce({
          status: 'error',
          message: 'failed to post outbound message',
        } as never);
      }
      await send('completed', 'exec-1', [input]);

      expect(execute).toHaveBeenCalledTimes(2 + rejections);
      expect(blocksOf(1).some(({ type }) => type === 'data_visualization')).toBe(true);
      expect(blocksOf(2).some(({ type }) => type === 'data_visualization')).toBe(false);
      if (rejections === 1) {
        expect(blocksOf(2).length).toBeGreaterThan(0);
      } else {
        expect(
          (execute.mock.calls[3][0].params.subActionParams as { blocks?: unknown }).blocks
        ).toBeUndefined();
      }
    });

    it('posts a terminal reply when the started reply was not confirmed', async () => {
      const { send, execute } = setup();
      execute.mockResolvedValueOnce({ status: 'error', message: 'not_in_channel' } as never);
      await send('started', 'exec-1', [input]);
      await send('completed', 'exec-1', [input]);
      expect(execute.mock.calls[1][0].params).toMatchObject({
        subAction: 'sendMessage',
        subActionParams: { channel: '#alerts', threadTs: '0.000001' },
      });
    });

    it('leaves the thread to later executions that do not ask for it', async () => {
      const { send, execute } = setup();
      await send('started', 'exec-1', [input]);
      await send('completed', 'exec-1', [input]);
      expect(await send('started', 'exec-2', [])).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
      expect(await send('completed', 'exec-2', [])).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
      expect(execute).toHaveBeenCalledTimes(2);
    });
  });

  it('fans out lifecycle messages and isolates destination connector errors', async () => {
    const { send, execute, client } = setup('ops');
    const inputs = [
      destination,
      { ...destination, connector_id: 'elastic-apps-slack', params: { channel: '#oncall' } },
    ];
    execute.mockResolvedValueOnce({ status: 'error', message: 'not_in_channel' } as never);
    expect(await send('started', 'exec-1', inputs)).toEqual({ sent: 1, failed: 1, unconfirmed: 0 });
    expect(await send('completed', 'exec-1', inputs)).toEqual({
      sent: 1,
      failed: 1,
      unconfirmed: 0,
    });
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute.mock.calls[1][0].actionId).toBe('elastic-apps-slack');
    expect((await client.get())?.spaceId).toBe('ops');
  });

  it('replay returns persisted counts without invoking Actions again', async () => {
    const { send, execute, getExecute } = setup();
    await send('started');
    await send('completed');
    expect(await send('started')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
    expect(await send('completed')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(getExecute).toHaveBeenCalledTimes(2);
  });

  it('a crash after claim blocks recreation and records missing-thread failures', async () => {
    const { send, execute, client } = setup();
    const routing = await client.initialize('exec-1', 'system-nightshift-investigation', [
      destination,
    ]);
    await client.claim('exec-1', routing.destinations[0].id, 'started', 'crashed', true);
    expect(await send('started')).toEqual({ sent: 0, failed: 0, unconfirmed: 1 });
    expect(await send('completed')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    expect(await send('started', 'exec-2')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    expect(execute).not.toHaveBeenCalled();
    expect((await client.get())?.attempts[2].error).toContain('unconfirmed');
  });

  it.each([undefined, '', 'not-a-timestamp', '123', 'x'.repeat(101)])(
    'success without a valid timestamp stays unconfirmed (%s)',
    async (ts) => {
      const { send, execute, client } = setup();
      execute.mockResolvedValue({ status: 'ok', data: { ts, channel: 'C123' } } as never);
      expect(await send('started')).toEqual({ sent: 0, failed: 0, unconfirmed: 1 });
      await send('started', 'exec-2');
      expect(execute).toHaveBeenCalledTimes(1);
      expect((await client.get())?.destinations[0].thread).toBeUndefined();
    }
  );

  it('definitely failed root delivery may try again in a later execution', async () => {
    const { send, execute } = setup();
    execute.mockResolvedValueOnce({ status: 'error', message: 'not_in_channel' } as never);
    expect(await send('started')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    expect(await send('started')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    expect(await send('started', 'exec-2')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('records findings without a thread as failed in the first write', async () => {
    const { send, execute, client } = setup();
    const serviceMessage = 'This Slack channel needs to be linked again.';
    execute.mockResolvedValueOnce({
      status: 'error',
      message: 'an error occurred while running the action',
      serviceMessage,
    } as never);
    expect(await send('started')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    const started = await client.get();
    expect(started?.attempts[0]).toMatchObject({
      phase: 'started',
      status: 'failed',
      error: serviceMessage,
    });
    expect(started && getSlackDeliveryStatus(started)).toMatchObject([
      { phase: 'started', status: 'failed', message: serviceMessage },
    ]);
    const record = jest.spyOn(client, 'record');

    expect(await send('completed')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    const completed = await client.get();
    expect(completed?.attempts[1]).toMatchObject({
      phase: 'completed',
      status: 'failed',
      error: MISSING_NOTIFICATION_THREAD,
    });
    expect(completed && getSlackDeliveryStatus(completed, new Set(['exec-1']))).toMatchObject([
      { phase: 'completed', status: 'failed', message: serviceMessage },
    ]);
    expect(await send('completed')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(record).not.toHaveBeenCalled();
  });

  it('connector exceptions remain unconfirmed with bounded diagnostics', async () => {
    const { send, execute, client } = setup();
    execute.mockRejectedValue(new Error('x'.repeat(20000)));
    expect(await send('started')).toEqual({ sent: 0, failed: 0, unconfirmed: 1 });
    expect((await client.get())?.attempts[0].error).toHaveLength(10000);
  });

  it('post success followed by failed result persistence leaves the claim and stops further posts', async () => {
    const { send, execute, client, update, logger } = setup();
    update
      .mockImplementationOnce(async () => {})
      .mockRejectedValueOnce(new Error('attachment unavailable'));
    const inputs = [destination, { ...destination, params: { channel: '#oncall' } }];
    await expect(send('started', 'exec-1', inputs)).rejects.toThrow('attachment unavailable');
    expect(execute).toHaveBeenCalledTimes(1);
    const routing = await client.get();
    expect(routing?.attempts[0].status).toBe('unconfirmed');
    expect(routing?.destinations[0].thread).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining('do not resend'));
    update.mockResolvedValue(undefined);
    expect(await send('started', 'exec-1', inputs)).toEqual({ sent: 1, failed: 0, unconfirmed: 1 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('a failed claim persistence prevents connector invocation', async () => {
    const { send, execute, update } = setup();
    update.mockRejectedValueOnce(new Error('claim failed'));
    await expect(send('started')).rejects.toThrow('claim failed');
    expect(execute).not.toHaveBeenCalled();
  });

  it('records destination preparation failures and continues to other destinations', async () => {
    const { send, execute, client } = setup();
    const inputs = [{ ...destination, type: 'unsupported' }, destination];
    expect(await send('started', 'exec-1', inputs)).toEqual({
      sent: 1,
      failed: 1,
      unconfirmed: 0,
    });
    expect(execute).toHaveBeenCalledTimes(1);
    const routing = await client.get();
    expect(routing?.attempts.map(({ status }) => status)).toEqual(['failed', 'sent']);
    expect(routing?.attempts[0].error).toContain('Unsupported notification type');
  });

  it('Actions setup failure records each failure without posting', async () => {
    const { send, getExecute, execute, client } = setup();
    getExecute.mockRejectedValue(new Error('Actions unavailable'));
    const inputs = [destination, { ...destination, params: { channel: '#oncall' } }];
    expect(await send('started', 'exec-1', inputs)).toEqual({
      sent: 0,
      failed: 2,
      unconfirmed: 0,
    });
    expect(getExecute).toHaveBeenCalledTimes(1);
    expect(execute).not.toHaveBeenCalled();
    expect((await client.get())?.attempts.map(({ error }) => error)).toEqual([
      'Actions unavailable',
      'Actions unavailable',
    ]);
  });

  it('cancellation during Actions setup stops delivery before any claims', async () => {
    const { send, getExecute, controller, execute, client } = setup();
    getExecute.mockImplementationOnce(async () => {
      controller.abort();
      return execute;
    });
    expect(await send('started')).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
    const routing = await client.get();
    expect(routing?.executions).toHaveLength(1);
    expect(routing?.attempts).toEqual([]);
    expect(execute).not.toHaveBeenCalled();
  });

  it('cancellation before delivery leaves no claim or attachment', async () => {
    const { send, controller, execute, client } = setup();
    controller.abort();
    expect(await send('started')).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
    expect(await client.get()).toBeUndefined();
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(['claim', 'isActive'] as const)(
    'cancellation during %s skips the connector and lets a failure start the thread',
    async (abortPoint) => {
      const { send, controller, execute, client } = setup();
      const claim = client.claim.bind(client);
      const isActive = client.isActive.bind(client);
      let claimed = false;
      jest.spyOn(client, 'claim').mockImplementationOnce(async (...args) => {
        const attempt = await claim(...args);
        claimed = true;
        if (abortPoint === 'claim') controller.abort();
        return attempt;
      });
      const isActiveSpy = jest.spyOn(client, 'isActive').mockImplementation(async () => {
        if (controller.signal.aborted) {
          throw new Error('Attachment read failed');
        }
        const active = await isActive();
        if (abortPoint === 'isActive' && claimed) controller.abort();
        return active;
      });
      expect(await send('started')).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
      expect(execute).not.toHaveBeenCalled();
      isActiveSpy.mockRestore();

      expect(await send('failed', 'exec-1', [destination], new AbortController().signal)).toEqual({
        sent: 1,
        failed: 0,
        unconfirmed: 0,
      });
      expect(execute.mock.calls[0][0].params.subActionParams).not.toHaveProperty('threadTs');
    }
  );

  it('cancellation during posting passes the signal and stops later destinations', async () => {
    const { send, controller, execute } = setup();
    execute.mockImplementation(async () => {
      controller.abort();
      return { actionId: 'saved-slack', status: 'ok', data: { ts: '1.2', channel: 'C123' } };
    });
    expect(
      await send('started', 'exec-1', [
        destination,
        { ...destination, params: { channel: '#oncall' } },
      ])
    ).toEqual({ sent: 0, failed: 0, unconfirmed: 1 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0].signal).toBe(controller.signal);
  });

  it('inactive attachments suppress lifecycle delivery', async () => {
    const { send, deactivate, execute } = setup();
    await send('started');
    deactivate();
    expect(await send('completed')).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it('terminal phases require initialization and cannot contradict an earlier phase', async () => {
    const { send, execute } = setup();
    await expect(send('completed')).rejects.toThrow('not initialized');
    await send('started');
    await send('completed');
    expect(await send('failed')).toEqual({ sent: 0, failed: 0, unconfirmed: 0 });
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it('creates a failure root before started and reuses it for the next execution', async () => {
    const { send, execute, client } = setup();
    expect(await send('failed')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
    expect(execute.mock.calls[0][0].params.subActionParams).not.toHaveProperty('threadTs');
    expect((await client.get())?.attempts[0].creates_root).toBe(true);
    await send('started', 'exec-2', []);
    await send('completed', 'exec-2', []);
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute.mock.calls[1][0].params).toMatchObject({
      subAction: 'updateMessage',
      subActionParams: { channel: 'C123', messageTs: '1.000001' },
    });
  });

  it('uses an explicit parent for early failure and freezes the execution snapshot', async () => {
    const { send, execute, client } = setup();
    const input = { ...destination, params: { channel: '#alerts', thread_ts: '0.1' } };
    await send('failed', 'exec-1', [input]);
    await send('failed', 'exec-1', [{ ...destination, params: { channel: '#another' } }]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0][0].params.subActionParams).toMatchObject({ threadTs: '0.1' });
    expect((await client.get())?.destinations).toHaveLength(1);
  });

  it('fans out an early failure once even with concurrent handlers', async () => {
    const { send, execute, client } = setup('ops');
    const inputs = [destination, { ...destination, params: { channel: '#oncall' } }];
    await Promise.all([send('failed', 'exec-1', inputs), send('failed', 'exec-1', inputs)]);
    expect(execute).toHaveBeenCalledTimes(2);
    expect((await client.get())?.attempts).toHaveLength(2);
  });

  it.each(['failed', 'timed_out'] as const)(
    'does not recreate an uncertain early %s root',
    async (phase) => {
      const { send, execute, client } = setup();
      execute.mockRejectedValueOnce(new Error('Connection lost'));
      expect(await send(phase)).toEqual({ sent: 0, failed: 0, unconfirmed: 1 });
      expect(await send(phase, 'exec-2', [])).toEqual({ sent: 0, failed: 1, unconfirmed: 0 });
      expect(execute).toHaveBeenCalledTimes(1);
      expect((await client.get())?.attempts[1].error).toContain('unconfirmed');
    }
  );

  it('can report a failure after a definitely rejected started root', async () => {
    const { send, execute } = setup();
    execute.mockResolvedValueOnce({ status: 'error', message: 'not_in_channel' } as never);
    await send('started');
    expect(await send('failed')).toEqual({ sent: 1, failed: 0, unconfirmed: 0 });
  });
});
