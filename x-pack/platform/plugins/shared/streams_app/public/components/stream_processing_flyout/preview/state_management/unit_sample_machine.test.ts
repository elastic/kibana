/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  UnitPreviewSampleRequest,
  UnitPreviewSampleResponse,
} from '@kbn/streams-plugin/common';
import { createActor, waitFor } from 'xstate';
import type { UnitSignal } from '../../../../services/unit_pipeline';
import type { PreviewRequestTarget } from '../../../../services/unit_preview/preview_node';
import {
  createFixtureUnitPreviewClient,
  createPreviewRouteError,
} from '../../../../services/unit_preview_client/fixture_unit_preview_client';
import { LOG_RECORDS } from '../../../../services/unit_preview_client/fixture_otlp_records';
import type { UnitPreviewClient } from '../../../../services/unit_preview_client/types';
import { createUnitPreviewSession, type UnitPreviewSession } from './unit_preview_session';
import { unitSampleMachine, type UnitSampleInput } from './unit_sample_machine';

const TARGET: PreviewRequestTarget = {
  unit: {
    unit: {
      sources: [{ id: 'src', type: 'otlp', supported_telemetry: ['logs', 'traces'] }],
      destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: ['logs', 'traces'] }],
      pipelines: [
        {
          id: 'main',
          supported_telemetry: ['logs', 'traces'],
          config: [
            { name: 'sources', value: ['src'] },
            { name: 'destinations', value: ['es'] },
          ],
        },
      ],
    },
    ui_metadata: {},
  },
  node: { pipeline: 'main' },
};

const response = (
  overrides: Partial<UnitPreviewSampleResponse> = {}
): UnitPreviewSampleResponse => ({
  records: LOG_RECORDS.slice(0, 2),
  scanned: 10,
  elsewhere: [],
  problems: [],
  reason: 'limit',
  ...overrides,
});

interface PendingCall {
  request: UnitPreviewSampleRequest;
  abortSignal: AbortSignal;
  resolve: (response: UnitPreviewSampleResponse) => void;
  reject: (error: unknown) => void;
}

const simulate: UnitPreviewClient['simulate'] = () =>
  Promise.reject(new Error('The sample machine does not simulate'));

const sampleWith = (sample: UnitPreviewClient['sample']): UnitPreviewClient => ({
  sample,
  simulate,
});

/** A client whose calls stay open until the test answers them, and reject when they are aborted. */
const createControlledClient = () => {
  const calls: PendingCall[] = [];
  const client: UnitPreviewClient = {
    sample: (request, { signal: abortSignal }) =>
      new Promise((resolve, reject) => {
        calls.push({ request, abortSignal, resolve, reject });
        abortSignal.addEventListener('abort', () =>
          reject(new DOMException('The request was aborted', 'AbortError'))
        );
      }),
    simulate,
  };
  return { client, calls, signalsCalled: () => calls.map(({ request }) => request.signal) };
};

const createSession = (): UnitPreviewSession & { stop: jest.Mock } => {
  const session = createUnitPreviewSession();
  return { ...session, stop: jest.fn(session.stop) };
};

const start = (input: Partial<UnitSampleInput> & Pick<UnitSampleInput, 'client'>) => {
  const signals: UnitSignal[] = ['logs', 'docs', 'traces'];
  const actor = createActor(unitSampleMachine, {
    input: {
      target: TARGET,
      signals,
      canSample: true,
      session: createSession(),
      busyRetryDelayMs: 1,
      ...input,
    },
  }).start();
  const statusOf = (signal: UnitSignal) => actor.getSnapshot().context.bySignal[signal]?.status;
  const settled = (signal: UnitSignal) =>
    waitFor(actor, ({ context }) => {
      const status = context.bySignal[signal]?.status;
      return status !== 'loading' && status !== 'idle';
    });
  return { actor, statusOf, settled };
};

describe('unitSampleMachine', () => {
  it('asks for the selected signal first, and for the others when it has answered', async () => {
    const { client, calls, signalsCalled } = createControlledClient();
    const { actor, statusOf, settled } = start({ client });

    expect(actor.getSnapshot().context.selectedSignal).toBe('logs');
    expect(signalsCalled()).toEqual(['logs']);
    expect([statusOf('logs'), statusOf('docs'), statusOf('traces')]).toEqual([
      'loading',
      'idle',
      'idle',
    ]);

    calls[0].resolve(response());
    await settled('logs');

    expect(signalsCalled()).toEqual(['logs', 'docs', 'traces']);
    expect(actor.getSnapshot().context.bySignal.logs).toEqual({
      status: 'loaded',
      records: LOG_RECORDS.slice(0, 2),
      scanned: 10,
      elsewhere: [],
      problems: [],
      reason: 'limit',
      partial: false,
    });
    expect([statusOf('docs'), statusOf('traces')]).toEqual(['loading', 'loading']);
  });

  it('sends the unit as published, the node and one signal, and no limit', () => {
    const { client, calls } = createControlledClient();
    start({ client });

    expect(calls[0].request).toEqual({
      unit: TARGET.unit.unit,
      node: { pipeline: 'main' },
      signal: 'logs',
    });
  });

  it('keeps the records as the service returned them', async () => {
    const { client, calls } = createControlledClient();
    const { actor, settled } = start({ client });
    const records = LOG_RECORDS.slice(0, 3);

    calls[0].resolve(response({ records }));
    await settled('logs');

    const state = actor.getSnapshot().context.bySignal.logs;
    expect(state?.status === 'loaded' && state.records).toBe(records);
  });

  it('marks a read that ran out of budget as partial', async () => {
    const { actor, settled } = start({
      client: createFixtureUnitPreviewClient({ scenario: 'budget' }),
    });

    await settled('logs');

    expect(actor.getSnapshot().context.bySignal.logs).toMatchObject({
      status: 'loaded',
      reason: 'budget',
      partial: true,
    });
  });

  it.each([
    ['notProvisioned', 'notProvisioned'],
    ['noData', 'noData'],
    ['exhaustedElsewhere', 'elsewhere'],
  ] as const)('reads an answer of %s without records as empty', async (scenario, reason) => {
    const { actor, settled } = start({ client: createFixtureUnitPreviewClient({ scenario }) });

    await settled('logs');

    expect(actor.getSnapshot().context.bySignal.logs).toMatchObject({ status: 'empty', reason });
  });

  it('does not ask for a signal the preview cannot show', async () => {
    const { client, calls, signalsCalled } = createControlledClient();
    const { statusOf, settled } = start({ client, signals: ['metrics', 'logs', 'profiles'] });

    calls[0].resolve(response());
    await settled('logs');

    expect(signalsCalled()).toEqual(['logs']);
    expect([statusOf('metrics'), statusOf('profiles')]).toEqual(['unsupported', 'unsupported']);
  });

  it('selects a signal of the node, and no other', () => {
    const { client } = createControlledClient();
    const { actor } = start({ client, signals: ['logs', 'metrics'] });

    actor.send({ type: 'signal.select', signal: 'metrics' });
    expect(actor.getSnapshot().context.selectedSignal).toBe('metrics');

    actor.send({ type: 'signal.select', signal: 'traces' });
    expect(actor.getSnapshot().context.selectedSignal).toBe('metrics');
  });

  it('aborts and asks again for the one signal that is refreshed', async () => {
    const { client, calls, signalsCalled } = createControlledClient();
    const { actor, statusOf, settled } = start({ client });
    calls[0].resolve(response());
    await settled('logs');
    calls[1].resolve(response({ records: [], reason: 'no_data' }));
    await settled('docs');

    actor.send({ type: 'signal.refresh', signal: 'traces' });

    expect(signalsCalled()).toEqual(['logs', 'docs', 'traces', 'traces']);
    expect(calls[2].abortSignal.aborted).toBe(true);
    expect(calls[3].abortSignal.aborted).toBe(false);
    expect([statusOf('logs'), statusOf('docs'), statusOf('traces')]).toEqual([
      'loaded',
      'empty',
      'loading',
    ]);

    // The call that the refresh replaced answers late, and is ignored.
    calls[2].resolve(response({ scanned: 1 }));
    calls[3].resolve(response({ scanned: 2 }));
    await settled('traces');

    expect(actor.getSnapshot().context.bySignal.traces).toMatchObject({ scanned: 2 });
  });

  it('does not refresh a signal the preview cannot show', () => {
    const { client, signalsCalled } = createControlledClient();
    const { actor, statusOf } = start({ client, signals: ['logs', 'metrics'] });

    actor.send({ type: 'signal.refresh', signal: 'metrics' });

    expect(signalsCalled()).toEqual(['logs']);
    expect(statusOf('metrics')).toBe('unsupported');
  });

  it('retries a busy answer once, and shows the records of the retry', async () => {
    const sample = jest
      .fn()
      .mockRejectedValueOnce(createPreviewRouteError(429, 'busy'))
      .mockResolvedValue(response());
    const { statusOf, settled } = start({ client: sampleWith(sample), signals: ['logs'] });

    await settled('logs');

    expect(sample).toHaveBeenCalledTimes(2);
    expect(statusOf('logs')).toBe('loaded');
  });

  it('fails as busy when the retry is busy too, and asks again on a refresh', async () => {
    const sample = jest.fn().mockRejectedValue(createPreviewRouteError(429, 'busy'));
    const { actor, settled } = start({ client: sampleWith(sample), signals: ['logs'] });

    await settled('logs');

    expect(sample).toHaveBeenCalledTimes(2);
    expect(actor.getSnapshot().context.bySignal.logs).toEqual({
      status: 'failed',
      failure: { kind: 'busy' },
    });

    sample.mockResolvedValue(response());
    actor.send({ type: 'signal.refresh', signal: 'logs' });
    await settled('logs');

    expect(actor.getSnapshot().context.bySignal.logs?.status).toBe('loaded');
  });

  it('keeps the failure of one signal to that signal', async () => {
    const { client, calls, signalsCalled } = createControlledClient();
    const { actor, statusOf, settled } = start({ client });

    calls[0].reject(createPreviewRouteError(502, 'failed', { detail: 'timeout' }));
    await settled('logs');

    expect(actor.getSnapshot().context.bySignal.logs).toEqual({
      status: 'failed',
      failure: { kind: 'failed', detail: 'timeout' },
    });
    expect(signalsCalled()).toEqual(['logs', 'docs', 'traces']);
    expect([statusOf('docs'), statusOf('traces')]).toEqual(['loading', 'loading']);
  });

  it.each([
    [501, 'notAvailable'],
    [503, 'notConfigured'],
  ] as const)('stops the session on a %i: no other signal is asked for', async (status, kind) => {
    const { client, calls, signalsCalled } = createControlledClient();
    const session = createSession();
    const { actor, settled } = start({ client, session });

    calls[0].reject(createPreviewRouteError(status, 'message'));
    await settled('logs');

    const { context } = actor.getSnapshot();
    expect(actor.getSnapshot().value).toBe('stopped');
    expect(context.sessionStopped).toEqual({ kind });
    expect(context.bySignal).toEqual({
      logs: { status: 'failed', failure: { kind } },
      docs: { status: 'failed', failure: { kind } },
      traces: { status: 'failed', failure: { kind } },
    });
    expect(session.stop).toHaveBeenCalledWith('sample', { kind });

    actor.send({ type: 'signal.refresh', signal: 'logs' });
    actor.send({ type: 'signal.refresh', signal: 'docs' });

    expect(signalsCalled()).toEqual(['logs']);
  });

  it('aborts the other calls when a refreshed signal stops the session', async () => {
    const { client, calls } = createControlledClient();
    const { actor, statusOf, settled } = start({ client });
    calls[0].resolve(response());
    await settled('logs');

    calls[1].reject(createPreviewRouteError(501, 'message'));
    await settled('docs');

    expect(calls[2].abortSignal.aborted).toBe(true);
    expect(actor.getSnapshot().value).toBe('stopped');
    expect([statusOf('logs'), statusOf('docs'), statusOf('traces')]).toEqual([
      'failed',
      'failed',
      'failed',
    ]);
  });

  it('asks for nothing in a session that was stopped before', () => {
    const { client, calls } = createControlledClient();
    const session = createSession();
    session.stop('sample', { kind: 'notConfigured' });

    const { actor } = start({ client, session });

    expect(calls).toHaveLength(0);
    expect(actor.getSnapshot().value).toBe('stopped');
    expect(actor.getSnapshot().context.bySignal.logs).toEqual({
      status: 'failed',
      failure: { kind: 'notConfigured' },
    });
  });

  it('still samples in a session in which only simulate was stopped', () => {
    const { client, signalsCalled } = createControlledClient();
    const session = createSession();
    session.stop('simulate', { kind: 'notAvailable' });

    const { actor } = start({ client, session });

    expect(signalsCalled()).toEqual(['logs']);
    expect(actor.getSnapshot().value).toBe('active');
  });

  it('asks for nothing when the node is not in the unit as sent', () => {
    const { client, calls } = createControlledClient();
    const { actor, statusOf } = start({ client, target: undefined });

    actor.send({ type: 'signal.refresh', signal: 'logs' });

    expect(calls).toHaveLength(0);
    expect(actor.getSnapshot().value).toBe('disabled');
    expect(statusOf('logs')).toBe('idle');
  });

  it('asks for nothing when the user may not sample', () => {
    const { client, calls } = createControlledClient();
    const { actor } = start({ client, canSample: false });

    actor.send({ type: 'signal.refresh', signal: 'logs' });

    expect(calls).toHaveLength(0);
    expect(actor.getSnapshot().value).toBe('disabled');
  });

  describe('when what is sampled changes', () => {
    const otherTarget: PreviewRequestTarget = { ...TARGET, node: { pipeline: 'main', route: 0 } };

    it('stops the calls in flight and samples the new target', async () => {
      const { client, calls } = createControlledClient();
      const session = createSession();
      const { actor, statusOf, settled } = start({ client, session });
      calls[0].resolve(response());
      await settled('logs');

      actor.send({
        type: 'input.changed',
        input: {
          client,
          session,
          target: otherTarget,
          signals: ['logs', 'traces'],
          canSample: true,
        },
      });

      expect(calls[1].abortSignal.aborted).toBe(true);
      expect(calls[2].abortSignal.aborted).toBe(true);
      expect(calls).toHaveLength(4);
      expect(calls[3].request.node).toEqual({ pipeline: 'main', route: 0 });
      expect(actor.getSnapshot().context.signals).toEqual(['logs', 'traces']);
      expect([statusOf('logs'), statusOf('docs'), statusOf('traces')]).toEqual([
        'loading',
        undefined,
        'idle',
      ]);
    });

    it('does not take the answer of a call for what was sampled before', async () => {
      const { client, calls } = createControlledClient();
      const session = createSession();
      const { actor, statusOf, settled } = start({ client, session });

      actor.send({
        type: 'input.changed',
        input: { client, session, target: otherTarget, signals: ['logs'], canSample: true },
      });
      calls[0].resolve(response({ records: [] }));
      calls[1].resolve(response());
      await settled('logs');

      expect(statusOf('logs')).toBe('loaded');
    });

    it('keeps the selected signal when the node still has it', () => {
      const { client } = createControlledClient();
      const session = createSession();
      const { actor } = start({ client, session });
      actor.send({ type: 'signal.select', signal: 'traces' });

      actor.send({
        type: 'input.changed',
        input: {
          client,
          session,
          target: otherTarget,
          signals: ['logs', 'traces'],
          canSample: true,
        },
      });
      expect(actor.getSnapshot().context.selectedSignal).toBe('traces');

      actor.send({
        type: 'input.changed',
        input: { client, session, target: otherTarget, signals: ['logs'], canSample: true },
      });
      expect(actor.getSnapshot().context.selectedSignal).toBe('logs');
    });

    it('stops asking when the node is no longer in the unit as sent', () => {
      const { client, calls } = createControlledClient();
      const session = createSession();
      const { actor } = start({ client, session });

      actor.send({
        type: 'input.changed',
        input: { client, session, target: undefined, signals: [], canSample: true },
      });

      expect(calls[0].abortSignal.aborted).toBe(true);
      expect(calls).toHaveLength(1);
      expect(actor.getSnapshot().value).toBe('disabled');
    });
  });

  it('aborts what is still loading when it stops', async () => {
    const { client, calls } = createControlledClient();
    const { actor, settled } = start({ client });
    calls[0].resolve(response());
    await settled('logs');

    actor.stop();

    expect(calls[1].abortSignal.aborted).toBe(true);
    expect(calls[2].abortSignal.aborted).toBe(true);
  });
});
