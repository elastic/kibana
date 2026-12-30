/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  UnitPreviewRecord,
  UnitPreviewSampleElsewhere,
  UnitPreviewSampleProblem,
  UnitPreviewSampleReason,
  UnitPreviewSampleResponse,
} from '@kbn/streams-plugin/common';
import {
  and,
  assign,
  enqueueActions,
  fromPromise,
  setup,
  type ActorRefFrom,
  type AnyActorRef,
} from 'xstate';
import type { FlattenableSignal } from '../../../../services/unit_preview/flatten_otlp';
import type { PreviewRequestTarget } from '../../../../services/unit_preview/preview_node';
import type { UnitSignal } from '../../../../services/unit_pipeline';
import {
  PREVIEW_FAILURE_KIND,
  isSessionStopping,
  toPreviewFailure,
  type PreviewFailure,
} from '../../../../services/unit_preview_client/preview_failure';
import type { UnitPreviewClient } from '../../../../services/unit_preview_client/types';
import { PREVIEW_CALL, type UnitPreviewSession } from './unit_preview_session';

// The sampled records of one open processing node, one set per signal. The flyout owns the
// machine: it starts when the flyout opens and stops when it closes, which aborts what is still
// loading and drops the records.

/** The signals whose records the pane can show. The others say "not supported yet" and are never asked for. */
export const SAMPLED_SIGNALS: readonly FlattenableSignal[] = ['logs', 'docs', 'traces'];

const isSampledSignal = (signal: UnitSignal): signal is FlattenableSignal =>
  (SAMPLED_SIGNALS as readonly UnitSignal[]).includes(signal);

export const SAMPLE_STATUS = {
  /** A signal the preview cannot show yet. */
  unsupported: 'unsupported',
  /** Not asked for yet. */
  idle: 'idle',
  loading: 'loading',
  loaded: 'loaded',
  /** An answer without records. */
  empty: 'empty',
  failed: 'failed',
} as const;

export const SAMPLE_EMPTY_REASON = {
  /** The unit cannot receive the signal yet. */
  notProvisioned: 'notProvisioned',
  /** The unit can receive the signal but holds no data. */
  noData: 'noData',
  /** All the data was read, and the draft sends it all elsewhere. */
  elsewhere: 'elsewhere',
  /** The read ran out of time or bytes before it found a record. */
  budget: 'budget',
} as const;
export type SampleEmptyReason = (typeof SAMPLE_EMPTY_REASON)[keyof typeof SAMPLE_EMPTY_REASON];

export type SignalSampleState =
  | { status: typeof SAMPLE_STATUS.unsupported | typeof SAMPLE_STATUS.idle }
  | { status: typeof SAMPLE_STATUS.loading }
  | {
      status: typeof SAMPLE_STATUS.loaded;
      /** As the service returned them. `simulate` takes them back unchanged. */
      records: UnitPreviewRecord[];
      scanned: number;
      elsewhere: UnitPreviewSampleElsewhere[];
      problems: UnitPreviewSampleProblem[];
      reason: UnitPreviewSampleReason;
      /** The read stopped with older data left, so these are not all the records it could find. */
      partial: boolean;
    }
  | {
      status: typeof SAMPLE_STATUS.empty;
      reason: SampleEmptyReason;
      scanned: number;
      elsewhere: UnitPreviewSampleElsewhere[];
      problems: UnitPreviewSampleProblem[];
    }
  | { status: typeof SAMPLE_STATUS.failed; failure: PreviewFailure };

export interface UnitSampleInput {
  client: UnitPreviewClient;
  /** The unit as sent and the node in it. `undefined` when the node is not in the sent unit. */
  target: PreviewRequestTarget | undefined;
  /** The signals of the node in the sent unit. The service refuses any other. */
  signals: readonly UnitSignal[];
  canSample: boolean;
  session: UnitPreviewSession;
  /** How long to wait before the one retry of a busy answer. */
  busyRetryDelayMs?: number;
}

type SampleActorRef = ActorRefFrom<typeof sampleSignal>;

export interface UnitSampleContext {
  client: UnitPreviewClient;
  target: PreviewRequestTarget | undefined;
  canSample: boolean;
  session: UnitPreviewSession;
  busyRetryDelayMs: number;
  signals: readonly UnitSignal[];
  selectedSignal: UnitSignal | undefined;
  bySignal: Partial<Record<UnitSignal, SignalSampleState>>;
  /** Set by a 501 or a 503. Nothing is called after it, and a refresh does nothing. */
  sessionStopped: PreviewFailure | undefined;
  /** The call in flight for a signal. */
  refs: Partial<Record<UnitSignal, SampleActorRef>>;
  /** Counts the calls for a signal, so the answer of a call that a refresh replaced is ignored. */
  tokens: Partial<Record<UnitSignal, number>>;
}

export type UnitSampleEvent =
  /** What is sampled changed: the calls in flight stop, and the sample starts over. */
  | { type: 'input.changed'; input: UnitSampleInput }
  | { type: 'signal.select'; signal: UnitSignal }
  | { type: 'signal.refresh'; signal: UnitSignal }
  | { type: 'sample.done'; signal: UnitSignal; token: number; response: UnitPreviewSampleResponse }
  | { type: 'sample.failed'; signal: UnitSignal; token: number; failure: PreviewFailure };

const DEFAULT_BUSY_RETRY_DELAY_MS = 1000;

const waitOrAbort = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('The request was aborted', 'AbortError'));
    if (signal.aborted) {
      abort();
      return;
    }
    const timeout = setTimeout(resolve, ms);
    signal.addEventListener(
      'abort',
      () => {
        clearTimeout(timeout);
        abort();
      },
      { once: true }
    );
  });

interface SampleSignalInput {
  client: UnitPreviewClient;
  target: PreviewRequestTarget;
  signal: FlattenableSignal;
  token: number;
  busyRetryDelayMs: number;
  parent: AnyActorRef;
}

/**
 * One `sample` call for one signal. A busy answer is retried once after a short wait. The result
 * goes to the machine as an event, unless the call was stopped first.
 */
const sampleSignal = fromPromise<void, SampleSignalInput>(
  async ({ input, signal: abortSignal }) => {
    const { client, target, signal, token, busyRetryDelayMs, parent } = input;
    // No `limit`: the service returns its default of 100.
    const request = { unit: target.unit.unit, node: target.node, signal };
    const sample = () => client.sample(request, { signal: abortSignal });

    try {
      const response = await sample().catch(async (error) => {
        if (toPreviewFailure(error).kind !== PREVIEW_FAILURE_KIND.busy) {
          throw error;
        }
        await waitOrAbort(busyRetryDelayMs, abortSignal);
        return sample();
      });
      if (!abortSignal.aborted) {
        parent.send({ type: 'sample.done', signal, token, response } satisfies UnitSampleEvent);
      }
    } catch (error) {
      const failure = toPreviewFailure(error);
      if (!abortSignal.aborted && failure.kind !== PREVIEW_FAILURE_KIND.aborted) {
        parent.send({ type: 'sample.failed', signal, token, failure } satisfies UnitSampleEvent);
      }
    }
  }
);

const EMPTY_REASONS: Partial<Record<UnitPreviewSampleReason, SampleEmptyReason>> = {
  not_provisioned: SAMPLE_EMPTY_REASON.notProvisioned,
  no_data: SAMPLE_EMPTY_REASON.noData,
  budget: SAMPLE_EMPTY_REASON.budget,
};

// The response is not checked on the way, so every list is read as possibly missing.
const toSignalState = (response: UnitPreviewSampleResponse): SignalSampleState => {
  const records = response.records ?? [];
  const elsewhere = response.elsewhere ?? [];
  const problems = response.problems ?? [];
  const scanned = response.scanned ?? 0;
  if (records.length === 0) {
    return {
      status: SAMPLE_STATUS.empty,
      // `exhausted` without records: the draft sends everything elsewhere.
      reason: EMPTY_REASONS[response.reason] ?? SAMPLE_EMPTY_REASON.elsewhere,
      scanned,
      elsewhere,
      problems,
    };
  }
  return {
    status: SAMPLE_STATUS.loaded,
    records,
    scanned,
    elsewhere,
    problems,
    reason: response.reason,
    partial: response.reason === 'budget',
  };
};

/**
 * The context after starting a call for each of the signals. Nothing starts without a target,
 * or for a signal that is not sampled.
 */
const startSampling = (
  context: UnitSampleContext,
  signals: readonly UnitSignal[],
  parent: AnyActorRef,
  spawnSample: (input: SampleSignalInput) => SampleActorRef
): Partial<Pick<UnitSampleContext, 'bySignal' | 'refs' | 'tokens'>> => {
  const { client, target, busyRetryDelayMs } = context;
  if (!target) {
    return {};
  }
  const bySignal = { ...context.bySignal };
  const refs = { ...context.refs };
  const tokens = { ...context.tokens };
  for (const signal of signals) {
    if (isSampledSignal(signal)) {
      const token = (tokens[signal] ?? 0) + 1;
      tokens[signal] = token;
      refs[signal] = spawnSample({ client, target, signal, token, busyRetryDelayMs, parent });
      bySignal[signal] = { status: SAMPLE_STATUS.loading };
    }
  }
  return { bySignal, refs, tokens };
};

const sampleActorId = ({ signal, token }: SampleSignalInput): string => `sample.${signal}.${token}`;

const withoutRef = (
  refs: UnitSampleContext['refs'],
  signal: UnitSignal
): UnitSampleContext['refs'] => {
  const { [signal]: _settled, ...rest } = refs;
  return rest;
};

/**
 * The context of a sample that has not started. The calls are counted across the inputs of the
 * machine, so the answer of a call for an earlier input is never taken for one of this input.
 */
const toContext = (
  input: UnitSampleInput,
  tokens: UnitSampleContext['tokens'] = {}
): UnitSampleContext => {
  const sessionStopped = input.session.getStopped(PREVIEW_CALL.sample);
  const canCall = input.canSample && input.target !== undefined;
  return {
    client: input.client,
    target: input.target,
    canSample: input.canSample,
    session: input.session,
    busyRetryDelayMs: input.busyRetryDelayMs ?? DEFAULT_BUSY_RETRY_DELAY_MS,
    signals: input.signals,
    selectedSignal: input.signals.find(isSampledSignal) ?? input.signals[0],
    bySignal: Object.fromEntries(
      input.signals.map((signal): [UnitSignal, SignalSampleState] => {
        if (!isSampledSignal(signal)) {
          return [signal, { status: SAMPLE_STATUS.unsupported }];
        }
        return [
          signal,
          sessionStopped && canCall
            ? { status: SAMPLE_STATUS.failed, failure: sessionStopped }
            : { status: SAMPLE_STATUS.idle },
        ];
      })
    ),
    sessionStopped,
    refs: {},
    tokens,
  };
};

export const unitSampleMachine = setup({
  types: {
    input: {} as UnitSampleInput,
    context: {} as UnitSampleContext,
    events: {} as UnitSampleEvent,
  },
  actors: { sampleSignal },
  actions: {
    startOver: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'input.changed') {
        return;
      }
      Object.values(context.refs).forEach((ref) => enqueue.stopChild(ref));
      const next = toContext(
        {
          ...event.input,
          busyRetryDelayMs: event.input.busyRetryDelayMs ?? context.busyRetryDelayMs,
        },
        context.tokens
      );
      // The signal that was looked at stays selected when the node still has it.
      const { selectedSignal } = context;
      enqueue.assign(
        selectedSignal && next.signals.includes(selectedSignal) ? { ...next, selectedSignal } : next
      );
    }),
    selectSignal: assign(({ context, event }) =>
      event.type === 'signal.select' && context.signals.includes(event.signal)
        ? { selectedSignal: event.signal }
        : {}
    ),
    // The selected signal goes first and alone. If its answer stops the session, the others are
    // never asked for; otherwise they start when it settles.
    startSelected: assign(({ context, spawn, self }) =>
      startSampling(
        context,
        context.selectedSignal ? [context.selectedSignal] : [],
        self,
        (input) => spawn('sampleSignal', { id: sampleActorId(input), input })
      )
    ),
    startIdle: assign(({ context, spawn, self }) =>
      startSampling(
        context,
        context.signals.filter((signal) => context.bySignal[signal]?.status === SAMPLE_STATUS.idle),
        self,
        (input) => spawn('sampleSignal', { id: sampleActorId(input), input })
      )
    ),
    restart: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'signal.refresh') {
        return;
      }
      const running = context.refs[event.signal];
      if (running) {
        enqueue.stopChild(running);
      }
      enqueue.assign(({ context: current, spawn, self }) =>
        startSampling(current, [event.signal], self, (input) =>
          spawn('sampleSignal', { id: sampleActorId(input), input })
        )
      );
    }),
    storeResponse: assign(({ context, event }) =>
      event.type === 'sample.done'
        ? {
            bySignal: { ...context.bySignal, [event.signal]: toSignalState(event.response) },
            refs: withoutRef(context.refs, event.signal),
          }
        : {}
    ),
    storeFailure: assign(({ context, event }) =>
      event.type === 'sample.failed'
        ? {
            bySignal: {
              ...context.bySignal,
              [event.signal]: { status: SAMPLE_STATUS.failed, failure: event.failure },
            },
            refs: withoutRef(context.refs, event.signal),
          }
        : {}
    ),
    stopSession: enqueueActions(({ context, event, enqueue }) => {
      if (event.type !== 'sample.failed') {
        return;
      }
      const { failure } = event;
      context.session.stop(PREVIEW_CALL.sample, failure);
      Object.values(context.refs).forEach((ref) => enqueue.stopChild(ref));
      enqueue.assign({
        sessionStopped: failure,
        refs: {},
        bySignal: Object.fromEntries(
          Object.entries(context.bySignal).map(([signal, state]) => [
            signal,
            state.status === SAMPLE_STATUS.unsupported
              ? state
              : { status: SAMPLE_STATUS.failed, failure },
          ])
        ),
      });
    }),
  },
  guards: {
    cannotSample: ({ context }) => !context.canSample || context.target === undefined,
    isSessionStopped: ({ context }) => context.sessionStopped !== undefined,
    isCurrentCall: ({ context, event }) =>
      (event.type === 'sample.done' || event.type === 'sample.failed') &&
      context.tokens[event.signal] === event.token,
    stopsSession: ({ event }) => event.type === 'sample.failed' && isSessionStopping(event.failure),
    canRefresh: ({ context, event }) => {
      if (event.type !== 'signal.refresh') {
        return false;
      }
      const status = context.bySignal[event.signal]?.status;
      return status !== undefined && status !== SAMPLE_STATUS.unsupported;
    },
  },
}).createMachine({
  id: 'unitSample',
  context: ({ input }) => toContext(input),
  initial: 'deciding',
  on: {
    'input.changed': { target: '.deciding', actions: 'startOver' },
    'signal.select': { actions: 'selectSignal' },
  },
  states: {
    deciding: {
      always: [
        { guard: 'cannotSample', target: 'disabled' },
        { guard: 'isSessionStopped', target: 'stopped' },
        { target: 'active' },
      ],
    },
    /** Nothing is called: the user may not sample, or the node is not in the sent unit. */
    disabled: {},
    active: {
      entry: 'startSelected',
      on: {
        'sample.done': {
          guard: 'isCurrentCall',
          actions: ['storeResponse', 'startIdle'],
        },
        'sample.failed': [
          {
            guard: and(['isCurrentCall', 'stopsSession']),
            target: 'stopped',
            actions: 'stopSession',
          },
          {
            guard: 'isCurrentCall',
            actions: ['storeFailure', 'startIdle'],
          },
        ],
        'signal.refresh': {
          guard: 'canRefresh',
          actions: 'restart',
        },
      },
    },
    /** A call answered that the preview is not available or not configured. */
    stopped: {},
  },
});

export type UnitSampleActorRef = ActorRefFrom<typeof unitSampleMachine>;
