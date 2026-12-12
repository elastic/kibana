/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import type {
  UnitPreviewSimulateRequest,
  UnitPreviewSimulateResponse,
} from '@kbn/streams-plugin/common';
import { createActor } from 'xstate';
import {
  EDITOR_DRAFT_KEY,
  mergeEditorDraft,
  toSimulateRequest,
  type KeyedProcessor,
  type SimulateInput,
  type SimulateRequest,
} from '../../../../services/unit_preview/simulate_target';
import {
  LOG_RECORDS,
  SPAN_RECORDS,
} from '../../../../services/unit_preview_client/fixture_otlp_records';
import { createSimulateFixtureResponse } from '../../../../services/unit_preview_client/fixture_simulate';
import { createPreviewRouteError } from '../../../../services/unit_preview_client/fixture_unit_preview_client';
import type { UnitPreviewClient } from '../../../../services/unit_preview_client/types';
import type { DraftProcessor } from '../../../../services/unit_processing';
import { SAMPLE_PREVIEW_PIPELINE_SLOT, SAMPLE_PREVIEW_UNIT } from '../sample_preview_fixtures';
import { createUnitPreviewSession, type UnitPreviewSession } from './unit_preview_session';
import {
  SIMULATE_BUSY_RETRIES,
  SIMULATE_TYPING_DEBOUNCE_MS,
  unitSimulateMachine,
  type UnitSimulateInput,
} from './unit_simulate_machine';

const BUSY_RETRY_DELAY_MS = 1000;

const processor = (description: string, id?: string): DraftProcessor => ({
  ...(id ? { id } : {}),
  type: 'add_fields',
  description,
  supported_telemetry: ['logs', 'traces'],
  config: [],
});

const PARSE = processor('saved', 'parse');
const LIST: KeyedProcessor[] = [{ key: 'step-0', processor: PARSE }];
// With a processor after the first, the first is one whose output can be asked for.
const TWO_STEPS: KeyedProcessor[] = [...LIST, { key: 'step-1', processor: processor('new') }];
const LOGS = LOG_RECORDS.slice(0, 4);
const SPANS = SPAN_RECORDS.slice(0, 4);

const INPUT: SimulateInput = {
  unit: SAMPLE_PREVIEW_UNIT,
  slot: SAMPLE_PREVIEW_PIPELINE_SLOT,
  signal: 'logs',
  sampled: LOGS,
  processors: LIST,
};

/** The call for the input, which these tests always have something to ask for. */
const requestFor = (change: Partial<SimulateInput> = {}): SimulateRequest => {
  const request = toSimulateRequest({ ...INPUT, ...change });
  if (!request) {
    throw new Error('The input has nothing to simulate');
  }
  return request;
};

/** The list while the editor is open on its first processor with `description` typed in. */
const draftOf = (description: string): SimulateRequest =>
  requestFor({
    processors: mergeEditorDraft(LIST, {
      editingKey: 'step-0',
      createPosition: 'end',
      draft: processor(description),
    }),
  });

interface PendingCall {
  request: UnitPreviewSimulateRequest;
  abortSignal: AbortSignal;
  /** Answers as the fixture service does for the request. */
  answer: () => UnitPreviewSimulateResponse;
  resolve: (response: UnitPreviewSimulateResponse) => void;
  reject: (error: unknown) => void;
}

/**
 * A client whose calls stay open until the test answers them. An aborted call rejects, as a
 * request does, unless `keepAborted`: then it can still be answered, as a call that was not
 * stopped in time.
 */
const createControlledClient = ({ keepAborted = false } = {}) => {
  const calls: PendingCall[] = [];
  const client: UnitPreviewClient = {
    sample: () => Promise.reject(new Error('The simulate machine does not sample')),
    simulate: (request, { signal: abortSignal }) =>
      new Promise((resolve, reject) => {
        const answer = () => {
          const response = createSimulateFixtureResponse('changed', request);
          resolve(response);
          return response;
        };
        calls.push({ request, abortSignal, answer, resolve, reject });
        if (!keepAborted) {
          abortSignal.addEventListener('abort', () =>
            reject(new DOMException('The request was aborted', 'AbortError'))
          );
        }
      }),
  };
  return { client, calls };
};

const createSession = (): UnitPreviewSession & { stop: jest.Mock } => {
  const session = createUnitPreviewSession();
  return { ...session, stop: jest.fn(session.stop) };
};

const start = (input: Partial<UnitSimulateInput> & Pick<UnitSimulateInput, 'client'>) => {
  const actor = createActor(unitSimulateMachine, {
    input: { session: createSession(), busyRetryDelayMs: BUSY_RETRY_DELAY_MS, ...input },
  }).start();
  const set = (request: SimulateRequest | undefined, mode: 'list' | 'draft' = 'list') =>
    actor.send({ type: 'request.set', request, mode });
  const hold = () => actor.send({ type: 'request.set', request: undefined, mode: 'hold' });
  const context = () => actor.getSnapshot().context;
  const state = () => actor.getSnapshot().value;
  return { actor, set, hold, context, state };
};

/** Lets the machine read the answers that were given. */
const settle = () => jest.advanceTimersByTimeAsync(0);

describe('unitSimulateMachine', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls nothing until there is something to simulate', async () => {
    const { client, calls } = createControlledClient();
    const { set, state } = start({ client });

    set(undefined);
    await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

    expect(calls).toHaveLength(0);
    expect(state()).toBe('idle');
  });

  it('simulates the list at once, and keeps the answer with its request', async () => {
    const { client, calls } = createControlledClient();
    const { set, context, state } = start({ client });
    const request = requestFor();

    set(request);

    expect(state()).toBe('running');
    expect(calls).toHaveLength(1);
    expect(calls[0].request).toEqual({
      unit: request.target.unit.unit,
      node: { pipeline: 'main' },
      signal: 'logs',
      records: LOGS,
    });
    expect(calls[0].request.records).toBe(LOGS);

    const response = calls[0].answer();
    await settle();

    expect(state()).toBe('idle');
    expect(context().results.logs).toEqual({
      shown: { request, response },
      baseline: { request, response },
    });
    expect(context().results.logs?.shown?.request).toBe(request);
  });

  it('does nothing for the request it already answered, in a new object or not', async () => {
    const { client, calls } = createControlledClient();
    const { set, state } = start({ client });
    set(requestFor());
    calls[0].answer();
    await settle();

    set(requestFor());
    set(requestFor({ processors: [{ key: 'other-key', processor: { ...PARSE } }] }));

    expect(calls).toHaveLength(1);
    expect(state()).toBe('idle');
  });

  it('does not start the call it is waiting for again', () => {
    const { client, calls } = createControlledClient();
    const { set, state } = start({ client });
    set(requestFor());

    set(requestFor());

    expect(calls).toHaveLength(1);
    expect(calls[0].abortSignal.aborted).toBe(false);
    expect(state()).toBe('running');
  });

  describe('typing in the editor', () => {
    it('waits for a pause in the typing, and simulates what was typed last', async () => {
      const { client, calls } = createControlledClient();
      const { set, state } = start({ client });

      set(draftOf('a'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS - 1);
      set(draftOf('ab'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS - 1);

      expect(calls).toHaveLength(0);
      expect(state()).toBe('debouncing');

      await jest.advanceTimersByTimeAsync(1);

      expect(calls).toHaveLength(1);
      expect(calls[0].request.unit.processors?.[0]).toMatchObject({
        id: 'parse',
        description: 'ab',
      });
    });

    it('does not wait again for the draft it is already waiting for', async () => {
      const { client, calls } = createControlledClient();
      const { set } = start({ client });

      set(draftOf('a'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS - 1);
      set(draftOf('a'), 'draft');
      await jest.advanceTimersByTimeAsync(1);

      expect(calls).toHaveLength(1);
    });

    it('stops the call for what was typed before', async () => {
      const { client, calls } = createControlledClient();
      const { set } = start({ client });
      set(draftOf('a'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      set(draftOf('ab'), 'draft');

      expect(calls[0].abortSignal.aborted).toBe(true);
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      expect(calls).toHaveLength(2);
    });

    it('never shows the answer of a call that a newer one replaced', async () => {
      const { client, calls } = createControlledClient({ keepAborted: true });
      const { set, context } = start({ client });
      const first = requestFor();
      const second = requestFor({ processors: [{ key: 'step-0', processor: processor('new') }] });
      set(first);

      set(second);
      calls[0].answer();
      await settle();

      expect(context().results.logs).toBeUndefined();

      const response = calls[1].answer();
      await settle();

      expect(context().results.logs?.shown).toEqual({ request: second, response });
    });

    it('keeps what is shown while the editor holds something that cannot be simulated', async () => {
      const { client, calls } = createControlledClient();
      const { set, hold, context, state } = start({ client });
      const list = requestFor();
      set(list);
      const response = calls[0].answer();
      await settle();

      set(draftOf('a'), 'draft');
      hold();
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      expect(calls).toHaveLength(1);
      expect(state()).toBe('idle');
      expect(context().mode).toBe('hold');
      expect(context().results.logs?.shown).toEqual({ request: list, response });
    });

    it('still takes the answer of a call that was on its way when the editor went on hold', async () => {
      const { client, calls } = createControlledClient();
      const { set, hold, context } = start({ client });
      const draft = draftOf('a');
      set(draft, 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      hold();
      const response = calls[0].answer();
      await settle();

      expect(calls[0].abortSignal.aborted).toBe(false);
      expect(context().results.logs).toEqual({ shown: { request: draft, response } });
    });

    it('simulates the draft that was on hold once it can be simulated again', async () => {
      const { client, calls } = createControlledClient();
      const { set, hold } = start({ client });
      set(draftOf('a'), 'draft');
      hold();

      set(draftOf('a'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      expect(calls).toHaveLength(1);
    });

    it('makes no second call when the editor is committed', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      set(draftOf('typed'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      const response = calls[0].answer();
      await settle();
      expect(context().results.logs?.baseline).toBeUndefined();

      const committed = requestFor({
        processors: [{ key: 'step-0', processor: processor('typed', 'parse') }],
      });
      set(committed);

      expect(calls).toHaveLength(1);
      expect(state()).toBe('idle');
      // The answer is now read by the keys of the list, and is the one to return to.
      expect(context().results.logs).toEqual({
        shown: { request: committed, response },
        baseline: { request: committed, response },
      });
      expect(context().results.logs?.shown?.request).toBe(committed);
    });

    it('reads the answer of a new processor by the key it gets when it is committed', async () => {
      const { client, calls } = createControlledClient();
      const { set, context } = start({ client });
      const created = processor('created');
      const draft = requestFor({
        processors: mergeEditorDraft(LIST, { createPosition: 'end', draft: created }),
      });
      set(draft, 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      calls[0].answer();
      await settle();
      expect(context().results.logs?.shown?.request.keys).toEqual(['step-0', EDITOR_DRAFT_KEY]);

      set(requestFor({ processors: [...LIST, { key: 'step-1', processor: created }] }));

      expect(calls).toHaveLength(1);
      expect(context().results.logs?.shown?.request.keys).toEqual(['step-0', 'step-1']);
    });

    it('simulates at once when the editor is committed before the typing paused', async () => {
      const { client, calls } = createControlledClient();
      const { set, state } = start({ client });
      set(draftOf('typed'), 'draft');

      set(requestFor({ processors: [{ key: 'step-0', processor: processor('typed', 'parse') }] }));

      expect(state()).toBe('running');
      expect(calls).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      expect(calls).toHaveLength(1);
    });

    it('returns to the answer of the list without a call when the editor is cancelled', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      const list = requestFor();
      set(list);
      const listResponse = calls[0].answer();
      await settle();
      set(draftOf('typed'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      calls[1].answer();
      await settle();
      expect(context().results.logs?.shown?.response).not.toBe(listResponse);

      set(requestFor());

      expect(calls).toHaveLength(2);
      expect(state()).toBe('idle');
      expect(context().results.logs?.shown?.response).toBe(listResponse);
    });

    it('stops the call for the draft when the editor is cancelled', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      set(requestFor());
      const listResponse = calls[0].answer();
      await settle();
      set(draftOf('typed'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      set(requestFor());
      await settle();

      expect(calls[1].abortSignal.aborted).toBe(true);
      expect(state()).toBe('idle');
      expect(context().failure).toBeUndefined();
      expect(context().results.logs?.shown?.response).toBe(listResponse);
    });
  });

  describe('what is simulated changes', () => {
    it('simulates other records, another selected step and another list', async () => {
      const { client, calls } = createControlledClient();
      const { set } = start({ client });
      const answerLast = async () => {
        calls[calls.length - 1].answer();
        await settle();
      };
      set(requestFor());
      await answerLast();

      set(requestFor({ sampled: [...LOGS] }));
      await answerLast();
      set(requestFor({ processors: TWO_STEPS }));
      await answerLast();
      set(requestFor({ processors: TWO_STEPS, outputAtKey: 'step-0' }));

      expect(calls).toHaveLength(4);
      expect(calls[2].request).not.toHaveProperty('output_at');
      expect(calls[3].request.output_at).toEqual({ step: 0 });
    });

    it('does not ask again when the last processor is selected, whose output it has', async () => {
      const { client, calls } = createControlledClient();
      const { set, state } = start({ client });
      set(requestFor({ processors: TWO_STEPS }));
      calls[0].answer();
      await settle();

      set(requestFor({ processors: TWO_STEPS, outputAtKey: 'step-1' }));

      expect(calls).toHaveLength(1);
      expect(state()).toBe('idle');
    });

    it('stops the call and shows nothing when there is nothing to simulate any more', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      set(requestFor());

      set(undefined);
      await settle();

      expect(calls[0].abortSignal.aborted).toBe(true);
      expect(state()).toBe('idle');
      expect(context().wanted).toBeUndefined();
      expect(context().failure).toBeUndefined();
    });

    it('does not show the answer from before there was nothing to simulate', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      const before = requestFor();
      set(before);
      const response = calls[0].answer();
      await settle();

      set(undefined);
      set(requestFor({ processors: TWO_STEPS }));

      expect(state()).toBe('running');
      expect(context().results.logs?.shown).toBeUndefined();

      set(undefined);
      set(requestFor());

      expect(calls).toHaveLength(2);
      expect(state()).toBe('idle');
      expect(context().results.logs?.shown).toEqual({ request: before, response });
    });

    it('keeps the answers per signal, so switching back asks for nothing', async () => {
      const { client, calls } = createControlledClient();
      const { set, context } = start({ client });
      const logs = requestFor();
      const traces = requestFor({ signal: 'traces', sampled: SPANS });
      set(logs);
      calls[0].answer();
      await settle();
      set(traces);
      calls[1].answer();
      await settle();

      set(requestFor());

      expect(calls).toHaveLength(2);
      expect(calls[1].request.signal).toBe('traces');
      expect(context().results.traces?.shown?.request).toBe(traces);
      expect(context().wanted?.signal).toBe('logs');
    });
  });

  describe('a busy service', () => {
    const busy = () => createPreviewRouteError(429, 'busy');

    it('asks again after a wait, and takes the answer', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      set(requestFor());

      calls[0].reject(busy());
      await settle();

      expect(state()).toBe('waitingBusy');
      await jest.advanceTimersByTimeAsync(BUSY_RETRY_DELAY_MS - 1);
      expect(calls).toHaveLength(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(calls).toHaveLength(2);

      calls[1].answer();
      await settle();

      expect(state()).toBe('idle');
      expect(context().failure).toBeUndefined();
      expect(context().results.logs?.shown).toBeDefined();
    });

    it('gives up after three more tries, and asks again on retry', async () => {
      const { client, calls } = createControlledClient();
      const { actor, set, context, state } = start({ client });
      set(requestFor());

      for (let attempt = 0; attempt <= SIMULATE_BUSY_RETRIES; attempt++) {
        calls[attempt].reject(busy());
        await jest.advanceTimersByTimeAsync(BUSY_RETRY_DELAY_MS);
      }

      expect(calls).toHaveLength(SIMULATE_BUSY_RETRIES + 1);
      expect(state()).toBe('idle');
      expect(context().failure).toEqual({ kind: 'busy' });

      // The same request is not made again by itself.
      set(requestFor());
      expect(calls).toHaveLength(SIMULATE_BUSY_RETRIES + 1);
      expect(context().failure).toEqual({ kind: 'busy' });

      actor.send({ type: 'request.retry' });

      expect(calls).toHaveLength(SIMULATE_BUSY_RETRIES + 2);
      expect(context().failure).toBeUndefined();
    });

    it('does not ask again for a request that was replaced while it waited', async () => {
      const { client, calls } = createControlledClient();
      const { set } = start({ client });
      set(requestFor());
      calls[0].reject(busy());
      await settle();

      set(undefined);
      await jest.advanceTimersByTimeAsync(BUSY_RETRY_DELAY_MS);

      expect(calls).toHaveLength(1);
    });
  });

  describe('a call that fails', () => {
    it('keeps the last answer next to the diagnostics of a draft that does not compile', async () => {
      const { client, calls } = createControlledClient();
      const { set, context, state } = start({ client });
      const list = requestFor();
      set(list);
      const response = calls[0].answer();
      await settle();
      const draft = draftOf('broken');
      set(draft, 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);

      const diagnostics = [{ code: 'invalid', message: 'no such field', path: '/processors/0' }];
      calls[1].reject(createPreviewRouteError(400, 'Bad Request', { diagnostics }));
      await settle();

      expect(state()).toBe('idle');
      expect(context().failure).toEqual({ kind: 'rejectedDraft', diagnostics });
      expect(context().wanted).toBe(draft);
      expect(context().results.logs?.shown).toEqual({ request: list, response });

      // The same draft is not sent again. Another one is.
      set(draftOf('broken'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      expect(calls).toHaveLength(2);
      expect(context().failure).toEqual({ kind: 'rejectedDraft', diagnostics });

      set(draftOf('fixed'), 'draft');
      expect(context().failure).toBeUndefined();
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      expect(calls).toHaveLength(3);
    });

    it('offers the call again after any other failure', async () => {
      const { client, calls } = createControlledClient();
      const { actor, set, context } = start({ client });
      set(requestFor());

      calls[0].reject(createPreviewRouteError(502, 'Bad Gateway', { detail: 'timeout' }));
      await settle();

      expect(context().failure).toEqual({ kind: 'failed', detail: 'timeout' });

      actor.send({ type: 'request.retry' });
      calls[1].answer();
      await settle();

      expect(context().failure).toBeUndefined();
      expect(context().results.logs?.shown).toBeDefined();
    });

    it('has nothing to retry without a failure', () => {
      const { client, calls } = createControlledClient();
      const { actor, set } = start({ client });

      actor.send({ type: 'request.retry' });
      set(requestFor());
      actor.send({ type: 'request.retry' });

      expect(calls).toHaveLength(1);
    });
  });

  describe('a service that cannot simulate', () => {
    it('stops asking after a 501, for this flyout and the next, and leaves sampling alone', async () => {
      const { client, calls } = createControlledClient();
      const session = createSession();
      const { set, context, state } = start({ client, session });
      set(requestFor());

      calls[0].reject(createPreviewRouteError(501, 'Not Implemented'));
      await settle();

      expect(state()).toBe('stopped');
      expect(context().sessionStopped).toEqual({ kind: 'notAvailable' });
      expect(session.stop).toHaveBeenCalledWith('simulate', { kind: 'notAvailable' });
      expect(session.getStopped('simulate')).toEqual({ kind: 'notAvailable' });
      expect(session.getStopped('sample')).toBeUndefined();

      set(requestFor({ processors: TWO_STEPS, outputAtKey: 'step-0' }));
      set(draftOf('typed'), 'draft');
      await jest.advanceTimersByTimeAsync(SIMULATE_TYPING_DEBOUNCE_MS);
      expect(calls).toHaveLength(1);

      const next = start({ client, session });
      next.set(requestFor());
      expect(next.state()).toBe('stopped');
      expect(calls).toHaveLength(1);
    });

    it('stops sampling too when there is no preview service', async () => {
      const { client, calls } = createControlledClient();
      const session = createSession();
      const { set, state } = start({ client, session });
      set(requestFor());

      calls[0].reject(createPreviewRouteError(503, 'Service Unavailable'));
      await settle();

      expect(state()).toBe('stopped');
      expect(session.getStopped('sample')).toEqual({ kind: 'notConfigured' });
    });
  });

  it('starts over with another client: the call stops and the answers are dropped', async () => {
    const { client, calls } = createControlledClient();
    const other = createControlledClient();
    const { actor, set, context, state } = start({ client });
    set(requestFor());
    calls[0].answer();
    await settle();
    set(requestFor({ processors: TWO_STEPS, outputAtKey: 'step-0' }));

    actor.send({
      type: 'input.changed',
      input: { client: other.client, session: createSession() },
    });

    expect(calls[1].abortSignal.aborted).toBe(true);
    expect(state()).toBe('idle');
    expect(context().results).toEqual({});

    set(requestFor());
    expect(other.calls).toHaveLength(1);
  });

  it('aborts the call when it stops', () => {
    const { client, calls } = createControlledClient();
    const { actor, set } = start({ client });
    set(requestFor());

    actor.stop();

    expect(calls[0].abortSignal.aborted).toBe(true);
  });
});
