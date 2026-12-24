/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { attempt, run, virtualClock } from '@kbn/core-base-server-internal';
import type { DeliveryEvent } from '../../delivery/events';
import type { DeliveryPolicy } from '../../delivery/policy';
import type { DeliverDocumentResult } from '../deliver_document';
import type { StoredEvent } from '../event_reader';
import type {
  ConsumerIO,
  ReadCheckpointResult,
  ReadEventsResult,
  RetryableFailure,
  WaitForChangeResult,
} from '../io';
import { BROADCAST_POLICY, createBroadcastMachine, type Outcome } from './machine';
import type { ControlState, State } from './state';
import { UNCHANGED_WAIT_MS } from './steps/wait_for_change';
import { RECOVERY_TARGET, SUCCESSORS } from './successors';

const TOPIC = 'orders';
const CONSUMER = 'auditPlugin.audit';
const IDENTITY = { topic: TOPIC, consumer: CONSUMER };

const readCheckpoint = (position: number | null, retryCount = 0): State => ({
  ...IDENTITY,
  controlState: 'READ_CHECKPOINT',
  position,
  retryCount,
});
const waitForChange = (position: number, retryCount = 0): State => ({
  ...IDENTITY,
  controlState: 'WAIT_FOR_CHANGE',
  position,
  retryCount,
});
const readEvents = (position: number, upTo: number, retryCount = 0): State => ({
  ...IDENTITY,
  controlState: 'READ_EVENTS',
  position,
  upTo,
  retryCount,
});
const handleEvent = (
  { events, nextAfter, upTo }: { events: readonly number[]; nextAfter: number; upTo: number },
  retryCount = 0
): State => ({
  ...IDENTITY,
  controlState: 'HANDLE_EVENT',
  events: events.map(storedEvent),
  nextAfter,
  upTo,
  retryCount,
});

const storedEvent = (seqNo: number): StoredEvent => ({
  type: 'event',
  seqNo,
  id: `event-${seqNo}`,
  topic: TOPIC,
  publisher: 'ordersPlugin',
  acceptedAt: '2026-12-23T00:00:00.000Z',
  serializedData: '{}',
});

const checkpointRead = (result: ReadCheckpointResult): Outcome => ({
  controlState: 'READ_CHECKPOINT',
  result,
});
const waited = (result: WaitForChangeResult): Outcome => ({
  controlState: 'WAIT_FOR_CHANGE',
  result,
});
const eventsRead = (result: ReadEventsResult): Outcome => ({ controlState: 'READ_EVENTS', result });
const delivered = (result: DeliverDocumentResult): Outcome => ({
  controlState: 'HANDLE_EVENT',
  result,
});

const isPosition = (value: number | null): boolean =>
  value === null || (Number.isSafeInteger(value) && value >= -1);

/** What must be true in every reachable state (Inv); one message per violation. */
const invariantViolations = (state: State): readonly string[] => {
  const check = (holds: boolean, message: string): readonly string[] => (holds ? [] : [message]);
  const common = check(
    Number.isSafeInteger(state.retryCount) && state.retryCount >= 0,
    `retryCount ${state.retryCount} is not a count`
  );
  switch (state.controlState) {
    case 'READ_CHECKPOINT':
    case 'WAIT_FOR_CHANGE':
      return [...common, ...check(isPosition(state.position), `position ${state.position}`)];
    case 'READ_EVENTS':
      return [
        ...common,
        ...check(isPosition(state.position), `position ${state.position}`),
        ...check(state.position < state.upTo, `position ${state.position} >= upTo ${state.upTo}`),
      ];
    case 'HANDLE_EVENT': {
      const seqNos = state.events.map(({ seqNo }) => seqNo);
      return [
        ...common,
        ...check(seqNos.length > 0, 'no event to handle'),
        ...check(
          seqNos.every((seqNo, index) => index === 0 || seqNo > seqNos[index - 1]),
          `events out of order: ${seqNos}`
        ),
        ...check(
          seqNos.every((seqNo) => seqNo <= state.nextAfter),
          `an event is past nextAfter ${state.nextAfter}: ${seqNos}`
        ),
        ...check(
          state.nextAfter <= state.upTo,
          `nextAfter ${state.nextAfter} > upTo ${state.upTo}`
        ),
      ];
    }
  }
};

/** The control states a step from `from` may reach: its row, or the recovery from a bug. */
const allowedTargets = ({ controlState }: State): readonly ControlState[] => [
  ...SUCCESSORS[controlState],
  RECOVERY_TARGET,
];

const unexpectedCall = (method: keyof ConsumerIO) => async (): Promise<never> => {
  throw new Error(`Unexpected call to ${method}.`);
};

/** Answers only what a test sets; any other call is a test bug. */
const NO_IO: ConsumerIO = {
  readCheckpoint: unexpectedCall('readCheckpoint'),
  readStartCheckpoint: unexpectedCall('readStartCheckpoint'),
  waitForCheckpointChange: unexpectedCall('waitForCheckpointChange'),
  readEvents: unexpectedCall('readEvents'),
  deliver: unexpectedCall('deliver'),
};

const machineWith = (io: Partial<ConsumerIO> = {}, policy?: DeliveryPolicy) =>
  createBroadcastMachine({ ...IDENTITY, io: { ...NO_IO, ...io }, policy });

/** `model` on an outcome: no action runs, so the step depends on the state and outcome alone. */
const stepFrom = (state: State, outcome: Outcome, policy?: DeliveryPolicy) =>
  machineWith({}, policy).model(state, { ok: true, value: outcome, completedAt: 0 });

const { maxHandlerRetries: MAX_RETRIES } = BROADCAST_POLICY;
const FAILURE: RetryableFailure = { type: 'retryable_failure', message: 'unavailable' };
const TRANSITIONED: DeliveryEvent = { type: 'transitioned' };
const log = (level: string) => expect.objectContaining({ type: 'log', level });
const skipped = (reason: string) => expect.objectContaining({ type: 'skipped', reason });

interface Row {
  readonly title: string;
  readonly from: State;
  readonly outcome: Outcome;
  readonly policy?: DeliveryPolicy;
  readonly to: State;
  readonly event: DeliveryEvent;
  readonly wait: number;
}

const ROWS: readonly Row[] = [
  {
    title: 'READ_CHECKPOINT starts at the start checkpoint',
    from: readCheckpoint(null),
    outcome: checkpointRead({ type: 'checkpoint', checkpoint: 5 }),
    to: waitForChange(5),
    event: log('debug'),
    wait: 0,
  },
  {
    title: 'READ_CHECKPOINT reads up to a higher checkpoint, still backing off',
    from: readCheckpoint(3, 2),
    outcome: checkpointRead({ type: 'checkpoint', checkpoint: 7 }),
    to: readEvents(3, 7, 2),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'READ_CHECKPOINT follows a checkpoint that went back',
    from: readCheckpoint(7),
    outcome: checkpointRead({ type: 'checkpoint', checkpoint: 4 }),
    to: waitForChange(4),
    event: log('warn'),
    wait: 0,
  },
  {
    title: 'READ_CHECKPOINT retries a failure',
    from: readCheckpoint(3),
    outcome: checkpointRead(FAILURE),
    to: readCheckpoint(3, 1),
    event: log('warn'),
    wait: 1_000,
  },
  {
    title: 'WAIT_FOR_CHANGE reads up to a new checkpoint',
    from: waitForChange(4, 1),
    outcome: waited({ type: 'changed', checkpoint: 9 }),
    to: readEvents(4, 9),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'WAIT_FOR_CHANGE polls again after an unchanged answer',
    from: waitForChange(4),
    outcome: waited({ type: 'unchanged' }),
    to: waitForChange(4),
    event: TRANSITIONED,
    wait: UNCHANGED_WAIT_MS,
  },
  {
    title: 'WAIT_FOR_CHANGE resyncs after a failure',
    from: waitForChange(4),
    outcome: waited(FAILURE),
    to: readCheckpoint(4, 1),
    event: log('warn'),
    wait: 1_000,
  },
  {
    title: 'READ_EVENTS hands a page over',
    from: readEvents(3, 9),
    outcome: eventsRead({
      type: 'events',
      events: [storedEvent(4), storedEvent(6)],
      nextAfter: 6,
    }),
    to: handleEvent({ events: [4, 6], nextAfter: 6, upTo: 9 }),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'READ_EVENTS waits after an empty page',
    from: readEvents(3, 9),
    outcome: eventsRead({ type: 'events', events: [], nextAfter: 9 }),
    to: waitForChange(9),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'READ_EVENTS resyncs after a failure',
    from: readEvents(3, 9),
    outcome: eventsRead(FAILURE),
    to: readCheckpoint(3, 1),
    event: log('warn'),
    wait: 1_000,
  },
  {
    title: 'HANDLE_EVENT moves to the next event of the page',
    from: handleEvent({ events: [4, 6], nextAfter: 6, upTo: 9 }, 2),
    outcome: delivered({ type: 'handled' }),
    to: handleEvent({ events: [6], nextAfter: 6, upTo: 9 }),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT reads the next page of a full one',
    from: handleEvent({ events: [6], nextAfter: 6, upTo: 9 }),
    outcome: delivered({ type: 'handled' }),
    to: readEvents(6, 9),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT waits once the page reached upTo',
    from: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }),
    outcome: delivered({ type: 'handled' }),
    to: waitForChange(9),
    event: TRANSITIONED,
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT retries a failed handler',
    from: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }, MAX_RETRIES - 1),
    outcome: delivered({ type: 'handler_failed', message: 'boom' }),
    to: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }, MAX_RETRIES),
    event: log('warn'),
    wait: 32_000,
  },
  {
    title: 'HANDLE_EVENT skips an event whose handler kept failing',
    from: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }, MAX_RETRIES),
    outcome: delivered({ type: 'handler_failed', message: 'boom' }),
    to: waitForChange(9),
    event: skipped('handler_failed'),
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT skips a failing event at once when the policy allows no retries',
    from: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }),
    outcome: delivered({ type: 'handler_failed', message: 'boom' }),
    policy: { maxHandlerRetries: 0 },
    to: waitForChange(9),
    event: skipped('handler_failed'),
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT skips an invalid event',
    from: handleEvent({ events: [4, 6], nextAfter: 6, upTo: 9 }),
    outcome: delivered({ type: 'invalid_event', message: 'not JSON' }),
    to: handleEvent({ events: [6], nextAfter: 6, upTo: 9 }),
    event: skipped('invalid_event'),
    wait: 0,
  },
  {
    title: 'HANDLE_EVENT never skips a newer event',
    from: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }, MAX_RETRIES + 3),
    outcome: delivered({ type: 'newer_version', schemaVersion: 2 }),
    to: handleEvent({ events: [6], nextAfter: 9, upTo: 9 }, MAX_RETRIES + 4),
    event: log('warn'),
    wait: 32_000,
  },
];

/** Every state recovers from a thrown action at the position it reached. */
const RECOVERY_ROWS = [
  { from: readCheckpoint(null, 1), to: readCheckpoint(null, 2) },
  { from: readCheckpoint(3, 1), to: readCheckpoint(3, 2) },
  { from: waitForChange(4, 1), to: readCheckpoint(4, 2) },
  { from: readEvents(3, 9, 1), to: readCheckpoint(3, 2) },
  { from: handleEvent({ events: [4, 6], nextAfter: 6, upTo: 9 }, 1), to: readCheckpoint(3, 2) },
].map((row) => ({
  ...row,
  title: `${row.from.controlState} recovers from a thrown action, to ${row.to.controlState} at ${
    'position' in row.to ? row.to.position : '?'
  }`,
}));

describe('broadcast machine', () => {
  it('starts in a state that satisfies the invariants', () => {
    const { initialState } = machineWith();
    expect(invariantViolations(initialState)).toEqual([]);
  });

  describe('takes one step from a state and an outcome', () => {
    it.each(ROWS)('$title', ({ from, outcome, policy, to, event, wait }) => {
      expect(invariantViolations(from)).toEqual([]);
      const step = stepFrom(from, outcome, policy);
      expect(step).toEqual({ state: to, event, wait });
      expect(invariantViolations(step.state)).toEqual([]);
      expect(SUCCESSORS[from.controlState]).toContain(step.state.controlState);
    });

    it.each(RECOVERY_ROWS)('$title', ({ from, to }) => {
      const step = machineWith().model(from, {
        ok: false,
        error: new Error('bug'),
        completedAt: 0,
      });
      expect(step).toEqual({
        state: to,
        event: expect.objectContaining({
          type: 'log',
          level: 'error',
          message: expect.stringMatching(/bug/),
        }),
        wait: 2_000,
      });
      expect(invariantViolations(step.state)).toEqual([]);
      expect(allowedTargets(from)).toContain(step.state.controlState);
    });

    it('replays a step from a serialized state and outcome', () => {
      ROWS.forEach(({ from, outcome, policy }) => {
        const [state, recorded]: [State, Outcome] = JSON.parse(JSON.stringify([from, outcome]));
        expect(stepFrom(state, recorded, policy)).toEqual(stepFrom(from, outcome, policy));
      });
    });

    it('throws on an outcome of another state, a bug', () => {
      expect(() => stepFrom(waitForChange(4), delivered({ type: 'handled' }))).toThrow(
        'An outcome of HANDLE_EVENT cannot move the consumer on from WAIT_FOR_CHANGE.'
      );
    });
  });

  describe('runs the action of its state', () => {
    const IO: Partial<ConsumerIO> = {
      readCheckpoint: async () => ({ type: 'checkpoint', checkpoint: 7 }),
      readStartCheckpoint: async () => ({ type: 'checkpoint', checkpoint: 5 }),
      waitForCheckpointChange: async () => ({ type: 'unchanged' }),
      readEvents: async () => ({ type: 'events', events: [], nextAfter: 9 }),
      deliver: async () => ({ type: 'handled' }),
    };

    it.each([
      [readCheckpoint(null), checkpointRead({ type: 'checkpoint', checkpoint: 5 })],
      [readCheckpoint(3), checkpointRead({ type: 'checkpoint', checkpoint: 7 })],
      [waitForChange(4), waited({ type: 'unchanged' })],
      [readEvents(3, 9), eventsRead({ type: 'events', events: [], nextAfter: 9 })],
      [handleEvent({ events: [6], nextAfter: 9, upTo: 9 }), delivered({ type: 'handled' })],
    ])('in %o, tagging its result with the state', async (state, expected) => {
      const action = machineWith(IO).next(state);
      if (action === null) {
        throw new Error(`No action in ${state.controlState}.`);
      }
      await expect(attempt(action, () => 0)).resolves.toEqual({
        ok: true,
        value: expected,
        completedAt: 0,
      });
    });
  });

  describe('on runs against a random events index', () => {
    const STEPS = 2_000;
    const PAGE_SIZE = 3;

    /** Park–Miller, seeded so a failing seed replays. Numbers in [0, 1). */
    const seededRandom = (seed: number) => {
      let current = seed;
      return (): number => {
        current = (current * 16_807) % 2_147_483_647;
        return (current - 1) / 2_147_483_646;
      };
    };

    /**
     * Keeps the IO contract with random answers: the checkpoint mostly grows and sometimes goes
     * back, every operation may fail or throw, and pages hold the topic's events after `after`.
     */
    const randomIO = (random: () => number): ConsumerIO => {
      let checkpoint = -1;
      const chance = (probability: number): boolean => random() < probability;
      const upTo = (bound: number): number => Math.floor(random() * bound);
      const moveCheckpoint = () => {
        if (chance(0.05)) {
          checkpoint = Math.max(-1, checkpoint - 1 - upTo(5));
        } else if (chance(0.5)) {
          checkpoint += 1 + upTo(5);
        }
      };
      const failure = (): RetryableFailure | undefined => {
        if (chance(0.02)) {
          throw new Error('bug');
        }
        return chance(0.1) ? FAILURE : undefined;
      };
      const readCheckpointAnswer = async () => {
        moveCheckpoint();
        return failure() ?? { type: 'checkpoint' as const, checkpoint };
      };
      return {
        readCheckpoint: readCheckpointAnswer,
        readStartCheckpoint: readCheckpointAnswer,
        waitForCheckpointChange: async (after) => {
          moveCheckpoint();
          return (
            failure() ??
            (checkpoint === after
              ? { type: 'unchanged' as const }
              : { type: 'changed' as const, checkpoint })
          );
        },
        readEvents: async ({ after, upTo: last }) => {
          const failed = failure();
          if (failed) {
            return failed;
          }
          const positions = Array.from(
            { length: last - after },
            (_, index) => after + 1 + index
          ).filter(() => chance(0.5));
          const events = positions.slice(0, PAGE_SIZE).map(storedEvent);
          const full = positions.length >= PAGE_SIZE;
          return { type: 'events', events, nextAfter: full ? events[PAGE_SIZE - 1].seqNo : last };
        },
        deliver: async () => {
          if (chance(0.02)) {
            throw new Error('bug');
          }
          const outcomes = [
            { type: 'handled' as const },
            { type: 'handled' as const },
            { type: 'handled' as const },
            { type: 'handler_failed' as const, message: 'boom' },
            { type: 'invalid_event' as const, message: 'not JSON' },
            { type: 'newer_version' as const, schemaVersion: 2 },
          ];
          return outcomes[upTo(outcomes.length)];
        },
      };
    };

    const statesOf = async (seed: number): Promise<readonly State[]> => {
      const machine = createBroadcastMachine({ ...IDENTITY, io: randomIO(seededRandom(seed)) });
      const states: State[] = [];
      for await (const { state } of run(machine, virtualClock())) {
        states.push(state);
        if (states.length === STEPS) {
          break;
        }
      }
      return states;
    };

    it.each([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])(
      'keeps the invariants and takes only declared edges (seed %i)',
      async (seed) => {
        const states = await statesOf(seed);
        expect(new Set(states.map(({ controlState }) => controlState))).toEqual(
          new Set(Object.keys(SUCCESSORS))
        );
        expect(states.flatMap(invariantViolations)).toEqual([]);
        const undeclared = states
          .slice(1)
          .filter((to, index) => !allowedTargets(states[index]).includes(to.controlState))
          .map((to, index) => `${states[index].controlState} -> ${to.controlState}`);
        expect(undeclared).toEqual([]);
      }
    );
  });
});
