/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { UnitPreviewSimulateResponse } from '@kbn/streams-plugin/common';
import { and, assign, fromPromise, setup, type ActorRefFrom } from 'xstate';
import type { FlattenableSignal } from '../../../../services/unit_preview/flatten_otlp';
import {
  isSameSimulateRequest,
  toSimulateRequestBody,
  type SimulateRequest,
} from '../../../../services/unit_preview/simulate_target';
import {
  PREVIEW_FAILURE_KIND,
  isSessionStopping,
  toPreviewFailure,
  type PreviewFailure,
} from '../../../../services/unit_preview_client/preview_failure';
import type { UnitPreviewClient } from '../../../../services/unit_preview_client/types';
import { PREVIEW_CALL, type UnitPreviewSession } from './unit_preview_session';

// What the processors of one open processing node do to its sampled records. The machine is told
// which call is wanted now and decides whether to make it: it never runs the same call twice, a
// newer call stops the one before, and an answer is stored with its request, so that it is never
// read against another list of processors or other records.

export const SIMULATE_MODE = {
  /** The list of processors as it is. Its call is made at once. */
  list: 'list',
  /** The list with what is typed in the editor. Its call waits for a pause in the typing. */
  draft: 'draft',
  /** The editor holds something that cannot be simulated. What was last shown stays. */
  hold: 'hold',
} as const;
export type SimulateMode = (typeof SIMULATE_MODE)[keyof typeof SIMULATE_MODE];

/** How long the typing has to pause before the draft of the editor is simulated. */
export const SIMULATE_TYPING_DEBOUNCE_MS = 300;

/** How often a busy answer is asked again before it is shown as a failure. */
export const SIMULATE_BUSY_RETRIES = 3;

const DEFAULT_BUSY_RETRY_DELAY_MS = 1000;

/** An answer with the call it answers. */
export interface SimulateResult {
  request: SimulateRequest;
  response: UnitPreviewSimulateResponse;
}

interface SignalResults {
  /** The last answer for the signal. */
  shown?: SimulateResult;
  /** The last answer for the list as it is, which closing the editor without a change returns to. */
  baseline?: SimulateResult;
}

export interface UnitSimulateInput {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
  /** How long to wait before a busy answer is asked again. */
  busyRetryDelayMs?: number;
}

export interface UnitSimulateContext {
  client: UnitPreviewClient;
  session: UnitPreviewSession;
  busyRetryDelayMs: number;
  /** The call that is wanted now. `undefined` when there is nothing to simulate. */
  wanted: SimulateRequest | undefined;
  mode: SimulateMode;
  /** The answers, kept per signal so that switching back to a signal asks for nothing. */
  results: Partial<Record<FlattenableSignal, SignalResults>>;
  /** Why the wanted call has no answer. It is not made again until it is retried. */
  failure: PreviewFailure | undefined;
  busyRetries: number;
  /** Set by a 501 or a 503. Nothing is called after it. */
  sessionStopped: PreviewFailure | undefined;
}

export type UnitSimulateEvent =
  /** Another client or session: the call in flight stops, and the answers are dropped. */
  | { type: 'input.changed'; input: UnitSimulateInput }
  /** What to simulate now. In `hold` the request is not read. */
  | { type: 'request.set'; request: SimulateRequest | undefined; mode: SimulateMode }
  /** Makes the failed call again. */
  | { type: 'request.retry' };

interface SimulateCallInput {
  client: UnitPreviewClient;
  request: SimulateRequest | undefined;
}

/** One `simulate` call. Stopping it aborts the request. */
const simulateCall = fromPromise<UnitPreviewSimulateResponse, SimulateCallInput>(
  async ({ input: { client, request }, signal }) => {
    if (!request) {
      // The machine only starts a call it has a request for.
      throw new Error('There is nothing to simulate');
    }
    return client.simulate(toSimulateRequestBody(request), { signal });
  }
);

const requestOf = (event: UnitSimulateEvent): SimulateRequest | undefined =>
  event.type === 'request.set' && event.mode !== SIMULATE_MODE.hold ? event.request : undefined;

const isSame = (left: SimulateRequest | undefined, right: SimulateRequest | undefined): boolean =>
  left !== undefined &&
  right !== undefined &&
  (left === right || isSameSimulateRequest(left, right));

const failureOf = (event: { error?: unknown }): PreviewFailure => toPreviewFailure(event.error);

/**
 * The results with `result` as the answer of its signal. The answer for the list as it is also
 * becomes the one to return to.
 */
const withResult = (
  results: UnitSimulateContext['results'],
  result: SimulateResult,
  mode: SimulateMode
): UnitSimulateContext['results'] => {
  const { signal } = result.request;
  return {
    ...results,
    [signal]: {
      ...results[signal],
      shown: result,
      ...(mode === SIMULATE_MODE.list ? { baseline: result } : {}),
    },
  };
};

/** The results without the answers that were last on screen. */
const withoutShown = (results: UnitSimulateContext['results']): UnitSimulateContext['results'] => {
  const kept: UnitSimulateContext['results'] = {};
  for (const signal of Object.keys(results) as FlattenableSignal[]) {
    const baseline = results[signal]?.baseline;
    if (baseline) {
      kept[signal] = { baseline };
    }
  }
  return kept;
};

const toContext = (input: UnitSimulateInput): UnitSimulateContext => ({
  client: input.client,
  session: input.session,
  busyRetryDelayMs: input.busyRetryDelayMs ?? DEFAULT_BUSY_RETRY_DELAY_MS,
  wanted: undefined,
  mode: SIMULATE_MODE.list,
  results: {},
  failure: undefined,
  busyRetries: 0,
  sessionStopped: input.session.getStopped(PREVIEW_CALL.simulate),
});

export const unitSimulateMachine = setup({
  types: {
    input: {} as UnitSimulateInput,
    context: {} as UnitSimulateContext,
    events: {} as UnitSimulateEvent,
  },
  actors: { simulateCall },
  delays: {
    typingDebounce: SIMULATE_TYPING_DEBOUNCE_MS,
    busyRetry: ({ context }) => context.busyRetryDelayMs,
  },
  actions: {
    startOver: assign(({ context, event }) =>
      event.type === 'input.changed'
        ? toContext({
            ...event.input,
            busyRetryDelayMs: event.input.busyRetryDelayMs ?? context.busyRetryDelayMs,
          })
        : {}
    ),
    storeMode: assign(({ event }) => (event.type === 'request.set' ? { mode: event.mode } : {})),
    // Nothing is on screen any more, so no answer is left to show while the next call is waited
    // for. The answers for the list as it was stay, to return to without a call.
    clearWanted: assign(({ context, event }) =>
      event.type === 'request.set'
        ? {
            wanted: undefined,
            mode: event.mode,
            failure: undefined,
            busyRetries: 0,
            results: withoutShown(context.results),
          }
        : {}
    ),
    // The same call with the keys the processors have now, which a commit of the editor changes.
    adoptWanted: assign(({ event }) =>
      event.type === 'request.set' ? { wanted: requestOf(event), mode: event.mode } : {}
    ),
    wantRequest: assign(({ event }) =>
      event.type === 'request.set'
        ? { wanted: requestOf(event), mode: event.mode, failure: undefined, busyRetries: 0 }
        : {}
    ),
    // The call was already answered: the answer is read against the request as it is now.
    adoptShown: assign(({ context, event }) => {
      const request = requestOf(event);
      const shown = request ? context.results[request.signal]?.shown : undefined;
      if (event.type !== 'request.set' || !request || !shown) {
        return {};
      }
      return {
        wanted: request,
        mode: event.mode,
        failure: undefined,
        busyRetries: 0,
        results: withResult(context.results, { ...shown, request }, event.mode),
      };
    }),
    restoreBaseline: assign(({ context, event }) => {
      const request = requestOf(event);
      const baseline = request ? context.results[request.signal]?.baseline : undefined;
      if (event.type !== 'request.set' || !request || !baseline) {
        return {};
      }
      return {
        wanted: request,
        mode: event.mode,
        failure: undefined,
        busyRetries: 0,
        results: withResult(context.results, { ...baseline, request }, event.mode),
      };
    }),
    storeResult: assign(({ context }, params: { response: UnitPreviewSimulateResponse }) =>
      context.wanted
        ? {
            failure: undefined,
            busyRetries: 0,
            results: withResult(
              context.results,
              { request: context.wanted, response: params.response },
              context.mode
            ),
          }
        : {}
    ),
    storeFailure: assign((_, params: { failure: PreviewFailure }) => ({
      failure: params.failure,
      busyRetries: 0,
    })),
    countBusyRetry: assign(({ context }) => ({ busyRetries: context.busyRetries + 1 })),
    clearFailure: assign({ failure: undefined, busyRetries: 0 }),
    stopSession: assign(({ context }, params: { failure: PreviewFailure }) => {
      context.session.stop(PREVIEW_CALL.simulate, params.failure);
      return { sessionStopped: params.failure, failure: undefined, busyRetries: 0 };
    }),
  },
  guards: {
    isSessionStopped: ({ context }) => context.sessionStopped !== undefined,
    isHold: ({ event }) => event.type === 'request.set' && event.mode === SIMULATE_MODE.hold,
    isList: ({ event }) => event.type === 'request.set' && event.mode === SIMULATE_MODE.list,
    isNothing: ({ event }) => requestOf(event) === undefined,
    isWanted: ({ context, event }) => isSame(context.wanted, requestOf(event)),
    isWantedThatFailed: ({ context, event }) =>
      context.failure !== undefined && isSame(context.wanted, requestOf(event)),
    isShown: ({ context, event }) => {
      const request = requestOf(event);
      return isSame(request && context.results[request.signal]?.shown?.request, request);
    },
    isBaseline: ({ context, event }) => {
      const request = requestOf(event);
      return isSame(request && context.results[request.signal]?.baseline?.request, request);
    },
    canRetry: ({ context }) => context.wanted !== undefined && context.failure !== undefined,
    isAborted: (_, params: { failure: PreviewFailure }) =>
      params.failure.kind === PREVIEW_FAILURE_KIND.aborted,
    canRetryBusy: ({ context }, params: { failure: PreviewFailure }) =>
      params.failure.kind === PREVIEW_FAILURE_KIND.busy &&
      context.busyRetries < SIMULATE_BUSY_RETRIES,
    stopsSession: (_, params: { failure: PreviewFailure }) => isSessionStopping(params.failure),
  },
}).createMachine({
  id: 'unitSimulate',
  context: ({ input }) => toContext(input),
  initial: 'deciding',
  on: {
    'input.changed': { target: '.deciding', actions: 'startOver' },
    // The first that applies. A state that has a call of its own to keep looks at the event
    // before these do.
    'request.set': [
      { guard: 'isSessionStopped', actions: 'storeMode' },
      // The typing that was waited for is not simulated. A call in flight still answers.
      { guard: 'isHold', actions: 'storeMode' },
      { guard: 'isNothing', target: '.idle', actions: 'clearWanted' },
      { guard: 'isShown', target: '.idle', actions: 'adoptShown' },
      { guard: and(['isList', 'isBaseline']), target: '.idle', actions: 'restoreBaseline' },
      { guard: 'isWantedThatFailed', target: '.idle', actions: 'adoptWanted' },
      { guard: 'isList', target: '.running', actions: 'wantRequest' },
      { target: '.debouncing', actions: 'wantRequest' },
    ],
  },
  states: {
    deciding: {
      always: [{ guard: 'isSessionStopped', target: 'stopped' }, { target: 'idle' }],
    },
    idle: {
      on: {
        'request.retry': { guard: 'canRetry', target: 'running', actions: 'clearFailure' },
      },
    },
    debouncing: {
      after: { typingDebounce: 'running' },
      on: {
        'request.set': [
          { guard: 'isHold', target: 'idle', actions: 'storeMode' },
          // The editor was committed while its draft waited: the list is simulated at once.
          { guard: and(['isWanted', 'isList']), target: 'running', actions: 'adoptWanted' },
          { guard: 'isWanted', actions: 'adoptWanted' },
        ],
      },
    },
    running: {
      invoke: {
        src: 'simulateCall',
        input: ({ context }) => ({ client: context.client, request: context.wanted }),
        onDone: {
          target: 'idle',
          actions: { type: 'storeResult', params: ({ event }) => ({ response: event.output }) },
        },
        onError: [
          {
            guard: { type: 'isAborted', params: ({ event }) => ({ failure: failureOf(event) }) },
            target: 'idle',
          },
          {
            guard: { type: 'canRetryBusy', params: ({ event }) => ({ failure: failureOf(event) }) },
            target: 'waitingBusy',
            actions: 'countBusyRetry',
          },
          {
            guard: { type: 'stopsSession', params: ({ event }) => ({ failure: failureOf(event) }) },
            target: 'stopped',
            actions: {
              type: 'stopSession',
              params: ({ event }) => ({ failure: failureOf(event) }),
            },
          },
          {
            target: 'idle',
            actions: {
              type: 'storeFailure',
              params: ({ event }) => ({ failure: failureOf(event) }),
            },
          },
        ],
      },
      on: {
        'request.set': { guard: 'isWanted', actions: 'adoptWanted' },
      },
    },
    /** The service had no free slot. The call is made again after a short wait. */
    waitingBusy: {
      after: { busyRetry: 'running' },
      on: {
        'request.set': { guard: 'isWanted', actions: 'adoptWanted' },
      },
    },
    /** A call answered that `simulate` is not available or that there is no preview service. */
    stopped: {},
  },
});

export type UnitSimulateActorRef = ActorRefFrom<typeof unitSimulateMachine>;
