/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { realClock, type Clock } from '@kbn/core-base-server-internal';
import type { PubSubEvent } from '@kbn/core-pubsub-server';
import { loggerMock } from '@kbn/logging-mocks';
import type { EventHandler } from '../../delivery/deliver';
import type { NewerDocument, ReadDocument, UnreadableDocument } from '../event_reader';
import {
  type EventsIO,
  type ReadCheckpointResult,
  type ReadEventsResult,
  type RetryableFailure,
  type WaitForChangeResult,
} from '../io';
import { createBroadcastDrain } from './broadcast_drain';
import { BROADCAST_POLICY } from './machine';
import { UNCHANGED_WAIT_MS } from './steps/wait_for_change';

const TOPIC = 'orders';
const CONSUMER = 'auditPlugin.audit';
const PAGE_SIZE = 2;
const LOG_PREFIX = `Pubsub consumer "${CONSUMER}" on topic "${TOPIC}": `;
const SKIPPED_LOG_META = { tags: ['pubsub', 'skipped_event'] };
const skipAttributes = (reason: string) => ({
  'kibana.pubsub.topic': TOPIC,
  'kibana.pubsub.consumer': CONSUMER,
  'kibana.pubsub.skip.reason': reason,
});

type Operation = 'readCheckpoint' | 'waitForCheckpointChange' | 'readEvents';

/**
 * The events index as the IO sees it: pages of two events, long polls released by the test, and
 * failures on demand. Like Elasticsearch, a read past the checkpoint fails. Like the IO, the
 * first wait after a failed one answers at once, unless a checkpoint read came in between.
 */
const createFakeEventsIndex = (signal: AbortSignal) => {
  let checkpoint = -1;
  let documents: Array<{ readonly topic: string; readonly document: ReadDocument }> = [];
  let waiters: Array<() => void> = [];
  const failures: Record<Operation, number> = {
    readCheckpoint: 0,
    waitForCheckpointChange: 0,
    readEvents: 0,
  };
  const throws: Record<Operation, number> = {
    readCheckpoint: 0,
    waitForCheckpointChange: 0,
    readEvents: 0,
  };
  const calls: Operation[] = [];
  let pollFailed = false;

  const release = () => {
    const released = waiters;
    waiters = [];
    released.forEach((resolve) => resolve());
  };

  const failing = (operation: Operation): RetryableFailure | undefined => {
    calls.push(operation);
    if (throws[operation] > 0) {
      throws[operation] -= 1;
      throw new TypeError(`${operation} broke`);
    }
    if (failures[operation] === 0) {
      return undefined;
    }
    failures[operation] -= 1;
    return { type: 'retryable_failure', message: `${operation} failed` };
  };

  const changeFrom = (after: number): WaitForChangeResult =>
    checkpoint === after ? { type: 'unchanged' } : { type: 'changed', checkpoint };

  const readCheckpoint = async (): Promise<ReadCheckpointResult> => {
    const failure = failing('readCheckpoint');
    if (failure) {
      return failure;
    }
    pollFailed = false;
    return { type: 'checkpoint', checkpoint };
  };

  const io: EventsIO = {
    readCheckpoint,
    waitForCheckpointChange: async (after): Promise<WaitForChangeResult> => {
      const failure = failing('waitForCheckpointChange');
      if (failure) {
        pollFailed = true;
        return failure;
      }
      if (pollFailed || checkpoint !== after) {
        pollFailed = false;
        return changeFrom(after);
      }
      await new Promise<void>((resolve, reject) => {
        waiters.push(resolve);
        signal.addEventListener('abort', () => reject(signal.reason));
      });
      return changeFrom(after);
    },
    readEvents: async ({ topic, after, upTo }): Promise<ReadEventsResult> => {
      const failure = failing('readEvents');
      if (failure) {
        return failure;
      }
      if (after >= upTo) {
        throw new Error(`A read needs after below upTo, got after ${after} and upTo ${upTo}.`);
      }
      if (upTo > checkpoint) {
        return { type: 'retryable_failure', message: 'Cannot wait for unissued seqNo checkpoint' };
      }
      const page = documents
        .filter(({ topic: other }) => other === topic)
        .map(({ document }) => document)
        .filter(({ seqNo }) => seqNo > after && seqNo <= upTo)
        .slice(0, PAGE_SIZE);
      const nextAfter = page.length < PAGE_SIZE ? upTo : page[page.length - 1].seqNo;
      return { type: 'events', events: page, nextAfter };
    },
  };

  return {
    io,
    calls,
    checkpoint: () => checkpoint,
    publish: (id: string, { topic = TOPIC, serializedData = '{}' } = {}) => {
      checkpoint += 1;
      documents.push({
        topic,
        document: {
          type: 'event',
          seqNo: checkpoint,
          id,
          topic,
          publisher: 'ordersPlugin',
          acceptedAt: '2026-12-01T00:00:00.000Z',
          serializedData,
        },
      });
      release();
    },
    /** A document of the topic that the reader could not turn into an event. */
    store: (document: Omit<UnreadableDocument, 'seqNo'> | Omit<NewerDocument, 'seqNo'>) => {
      checkpoint += 1;
      documents.push({ topic: TOPIC, document: { ...document, seqNo: checkpoint } });
      release();
    },
    /** A restore that lost the writes above `to`. */
    rewind: (to: number) => {
      checkpoint = to;
      documents = documents.filter(({ document }) => document.seqNo <= to);
      release();
    },
    /** Long polls answer with the same checkpoint, as when 20 seconds pass. */
    timeOutLongPolls: release,
    fail: (operation: Operation, times = 1) => {
      failures[operation] += times;
    },
    throwOn: (operation: Operation, times = 1) => {
      throws[operation] += times;
    },
    isWaiting: () => waiters.length > 0,
  };
};

const waitFor = async (condition: () => boolean): Promise<void> => {
  const deadline = Date.now() + 2_000;
  while (!condition()) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for the condition.');
    }
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

interface HarnessOptions {
  readonly handler?: EventHandler;
  /** Runs on the index before the drain starts, which then starts at the index's checkpoint. */
  readonly arrange?: (fake: ReturnType<typeof createFakeEventsIndex>) => void;
  /** Records the waits and resolves at once, unless another clock is given. */
  readonly clock?: Clock;
  readonly handlerTimeoutMs?: number;
}

const createHarness = ({
  handler = () => {},
  arrange,
  clock,
  handlerTimeoutMs,
}: HarnessOptions = {}) => {
  const lifetime = new AbortController();
  const fake = createFakeEventsIndex(lifetime.signal);
  arrange?.(fake);
  const logger = loggerMock.create();
  const waits: number[] = [];
  const recordingClock: Clock = {
    now: () => 0,
    sleep: async (duration) => {
      waits.push(duration);
    },
  };
  const counters = { skippedEvents: { add: jest.fn() }, handlerTimeouts: { add: jest.fn() } };
  const drain = createBroadcastDrain({
    io: fake.io,
    handler,
    from: fake.checkpoint(),
    handlerTimeoutMs,
    topic: TOPIC,
    consumer: CONSUMER,
    logger,
    clock: clock ?? recordingClock,
    counters,
  });
  const runs = [drain.run(lifetime.signal)];

  return {
    fake,
    logger,
    waits,
    skippedEvents: counters.skippedEvents,
    handlerTimeouts: counters.handlerTimeouts,
    firstRun: runs[0],
    /** Runs the drain again, as the supervisor does after a crash. */
    restart: () => {
      runs.push(drain.run(lifetime.signal));
    },
    stop: async () => {
      lifetime.abort();
      await Promise.allSettled(runs);
    },
  };
};

/** Records the ids it receives; `fail` decides whether a call throws. */
const recordingHandler = (fail: (id: string, attempt: number) => boolean = () => false) => {
  const received: string[] = [];
  const handler = ({ id }: PubSubEvent<unknown>) => {
    received.push(id);
    if (fail(id, received.filter((other) => other === id).length)) {
      throw new Error(`cannot handle ${id}`);
    }
  };
  return { received, handler };
};

describe('createBroadcastDrain', () => {
  it('delivers the events of the topic after its start position, in order, across pages', async () => {
    const { received, handler } = recordingHandler();
    const { fake, stop } = createHarness({
      handler,
      arrange: (index) => index.publish('before-start'),
    });
    await waitFor(fake.isWaiting);

    ['order-1', 'order-2', 'order-3'].forEach((id) => fake.publish(id));
    fake.publish('invoice-1', { topic: 'invoices' });
    fake.publish('order-4');
    await waitFor(() => received.length === 4 && fake.isWaiting());

    expect(received).toEqual(['order-1', 'order-2', 'order-3', 'order-4']);
    await stop();
  });

  it('waits a moment before polling again when a long poll answers with the same checkpoint', async () => {
    const { fake, waits, stop } = createHarness();
    await waitFor(fake.isWaiting);

    fake.timeOutLongPolls();
    await waitFor(() => waits.length === 1 && fake.isWaiting());

    expect(waits).toEqual([UNCHANGED_WAIT_MS]);
    await stop();
  });

  it('retries a failing handler with growing delays, then moves to the next event', async () => {
    const { received, handler } = recordingHandler(
      (id, attempt) => id === 'order-1' && attempt < 3
    );
    const { fake, waits, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);

    fake.publish('order-1');
    fake.publish('order-2');
    await waitFor(() => received.length === 4);

    expect(received).toEqual(['order-1', 'order-1', 'order-1', 'order-2']);
    expect(waits).toEqual([1_000, 2_000]);
    await stop();
  });

  it('skips an event after about a minute of handler failures, then logs and counts the skip', async () => {
    const { received, handler } = recordingHandler((id) => id === 'poison');
    const { fake, waits, logger, skippedEvents, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);

    fake.publish('poison');
    fake.publish('order-2');
    await waitFor(() => received.includes('order-2'));

    expect(received.filter((id) => id === 'poison')).toHaveLength(
      BROADCAST_POLICY.maxHandlerRetries + 1
    );
    expect(waits.reduce((total, ms) => total + ms, 0)).toBe(63_000);
    expect(logger.error).toHaveBeenCalledWith(
      `${LOG_PREFIX}Handler failed on event "poison" at 0: cannot handle poison. Skipping it.`,
      SKIPPED_LOG_META
    );
    expect(skippedEvents.add).toHaveBeenCalledWith(1, skipAttributes('handler_failed'));
    await stop();
  });

  it('skips an event whose data does not parse, without retrying it, then logs and counts the skip', async () => {
    const { received, handler } = recordingHandler();
    const { fake, waits, logger, skippedEvents, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);

    fake.publish('broken', { serializedData: '{"total":' });
    fake.publish('order-2');
    await waitFor(() => received.length === 1);

    expect(received).toEqual(['order-2']);
    expect(waits).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining(`${LOG_PREFIX}Skipping event "broken" at 0: its data does not parse`),
      SKIPPED_LOG_META
    );
    expect(skippedEvents.add).toHaveBeenCalledWith(1, skipAttributes('invalid_event'));
    await stop();
  });

  it('skips a document it cannot read, then logs and counts the skip', async () => {
    const { received, handler } = recordingHandler();
    const { fake, waits, logger, skippedEvents, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);

    fake.store({ type: 'unreadable', documentId: 'doc-1', reason: 'it has no source' });
    fake.publish('order-2');
    await waitFor(() => received.length === 1);

    expect(received).toEqual(['order-2']);
    expect(waits).toEqual([]);
    expect(logger.error).toHaveBeenCalledWith(
      `${LOG_PREFIX}Skipping document "doc-1" at 0: it has no source.`,
      SKIPPED_LOG_META
    );
    expect(skippedEvents.add).toHaveBeenCalledWith(1, skipAttributes('invalid_event'));
    await stop();
  });

  it('waits on a document from a newer version instead of skipping it', async () => {
    const waits: number[] = [];
    const clock: Clock = {
      now: () => 0,
      sleep: (duration, signal) => {
        waits.push(duration);
        if (waits.length < 4) {
          return Promise.resolve();
        }
        return new Promise((resolve) => signal?.addEventListener('abort', () => resolve()));
      },
    };
    const { received, handler } = recordingHandler();
    const { fake, logger, skippedEvents, stop } = createHarness({ handler, clock });
    await waitFor(fake.isWaiting);

    fake.store({ type: 'newer_version', documentId: 'doc-1', schemaVersion: 2 });
    fake.publish('order-2');
    await waitFor(() => waits.length === 4);

    expect(received).toEqual([]);
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    expect(logger.warn).toHaveBeenCalledWith(
      `${LOG_PREFIX}Waiting for this node to be upgraded: document "doc-1" at 0 has schema version 2, above 1. Attempt 4, next in 8s.`
    );
    expect(skippedEvents.add).not.toHaveBeenCalled();
    await stop();
  });

  it('reads the checkpoint again after a failed read, and still delivers the events', async () => {
    const { received, handler } = recordingHandler();
    const { fake, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);
    fake.fail('readEvents');

    fake.publish('order-1');
    await waitFor(() => received.length === 1);

    expect(fake.calls.slice(0, 4)).toEqual([
      'waitForCheckpointChange',
      'readEvents',
      'readCheckpoint',
      'readEvents',
    ]);
    await stop();
  });

  it('keeps backing off while reads fail, even when the checkpoint reads in between succeed', async () => {
    const { received, handler } = recordingHandler();
    const { fake, waits, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);
    fake.fail('readEvents', 3);

    fake.publish('order-1');
    await waitFor(() => received.length === 1);

    expect(waits).toEqual([1_000, 2_000, 4_000]);
    await stop();
  });

  it('keeps backing off while long polls fail, even when the checkpoint reads in between succeed', async () => {
    const { fake, waits, stop } = createHarness({
      arrange: (index) => index.fail('waitForCheckpointChange', 3),
    });

    await waitFor(fake.isWaiting);

    expect(waits).toEqual([1_000, 2_000, 4_000]);
    await stop();
  });

  it('backs off and reads again from where it was when an action throws', async () => {
    const { received, handler } = recordingHandler();
    const { fake, waits, logger, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);
    fake.throwOn('readEvents');

    fake.publish('order-1');
    await waitFor(() => received.length === 1);

    expect(received).toEqual(['order-1']);
    expect(waits).toEqual([1_000]);
    expect(logger.error).toHaveBeenCalledWith(
      `${LOG_PREFIX}Unexpected error in READ_EVENTS: readEvents broke. Attempt 1, next in 1s.`
    );
    await stop();
  });

  it('follows the checkpoint down after a restore, and delivers the events written after it', async () => {
    const { received, handler } = recordingHandler();
    const { fake, logger, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);
    fake.publish('order-1');
    fake.publish('order-2');
    await waitFor(() => received.length === 2 && fake.isWaiting());

    fake.rewind(0);
    await waitFor(() => logger.warn.mock.calls.length === 1 && fake.isWaiting());
    fake.publish('order-2-again');
    await waitFor(() => received.length === 3);

    expect(received).toEqual(['order-1', 'order-2', 'order-2-again']);
    expect(logger.warn).toHaveBeenCalledWith(
      `${LOG_PREFIX}Global checkpoint went back from 1 to 0; continuing from 0.`
    );
    await stop();
  });

  it('logs and counts a handler still running after the timeout, and delivers the next event once it finishes', async () => {
    const release = Promise.withResolvers<void>();
    const received: string[] = [];
    const handler = async ({ id }: PubSubEvent<unknown>) => {
      received.push(id);
      if (id === 'slow') {
        await release.promise;
      }
    };
    const { fake, logger, handlerTimeouts, stop } = createHarness({
      handler,
      handlerTimeoutMs: 5,
    });
    await waitFor(fake.isWaiting);

    fake.publish('slow');
    fake.publish('order-2');
    await waitFor(() => handlerTimeouts.add.mock.calls.length === 1);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(received).toEqual(['slow']);

    release.resolve();
    await waitFor(() => received.length === 2);

    expect(received).toEqual(['slow', 'order-2']);
    expect(logger.error).toHaveBeenCalledWith(
      `${LOG_PREFIX}Handler still running on event "slow" after 0.005s; later events wait for it.`,
      { tags: ['pubsub', 'handler_timeout'] }
    );
    expect(handlerTimeouts.add).toHaveBeenCalledWith(1, {
      'kibana.pubsub.topic': TOPIC,
      'kibana.pubsub.consumer': CONSUMER,
    });
    await stop();
  });

  it('resumes a restarted run after the last event it handled, not at its start position', async () => {
    let clockBroke = false;
    const clock: Clock = {
      now: () => 0,
      sleep: async () => {
        if (!clockBroke) {
          clockBroke = true;
          throw new Error('clock broke');
        }
      },
    };
    const { received, handler } = recordingHandler(
      (id, attempt) => id === 'order-2' && attempt === 1
    );
    const { fake, firstRun, restart, stop } = createHarness({ handler, clock });
    await waitFor(fake.isWaiting);

    fake.publish('order-1');
    fake.publish('order-2');
    await expect(firstRun).rejects.toThrow('clock broke');
    restart();
    await waitFor(() => received.length === 3);

    // The event in flight when the run crashed is delivered again; the ones before it are not.
    expect(received).toEqual(['order-1', 'order-2', 'order-2']);
    await stop();
  });

  it('keeps delivering, without ending the run, when logging what it did fails', async () => {
    const { received, handler } = recordingHandler();
    const { fake, logger, firstRun, stop } = createHarness({ handler });
    logger.error.mockImplementation(() => {
      throw new Error('log sink down');
    });
    let ended = false;
    void firstRun.then(
      () => {
        ended = true;
      },
      () => {
        ended = true;
      }
    );
    await waitFor(fake.isWaiting);

    fake.publish('order-1');
    fake.publish('broken', { serializedData: '{"total":' });
    fake.publish('order-2');
    fake.publish('order-3');
    await waitFor(() => received.length === 3 && fake.isWaiting());

    expect(received).toEqual(['order-1', 'order-2', 'order-3']);
    expect(logger.error).toHaveBeenCalled();
    expect(ended).toBe(false);
    await stop();
  });

  it('keeps delivering when reporting a slow handler fails', async () => {
    const release = Promise.withResolvers<void>();
    const received: string[] = [];
    const handler = async ({ id }: PubSubEvent<unknown>) => {
      received.push(id);
      if (id === 'slow') {
        await release.promise;
      }
    };
    const { fake, logger, stop } = createHarness({ handler, handlerTimeoutMs: 5 });
    logger.error.mockImplementation(() => {
      throw new Error('log sink down');
    });
    await waitFor(fake.isWaiting);

    fake.publish('slow');
    fake.publish('order-2');
    await waitFor(() => logger.error.mock.calls.length === 1);
    release.resolve();
    await waitFor(() => received.length === 2);

    expect(received).toEqual(['slow', 'order-2']);
    await stop();
  });

  it('ends while waiting for the checkpoint once Kibana stops, and delivers nothing after', async () => {
    const { received, handler } = recordingHandler();
    const { fake, stop } = createHarness({ handler });
    await waitFor(fake.isWaiting);

    await stop();
    fake.publish('order-1');
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(received).toEqual([]);
  });

  it('ends during a backoff once Kibana stops, without waiting for it', async () => {
    const { received, handler } = recordingHandler(() => true);
    const { fake, stop } = createHarness({ handler, clock: realClock });
    await waitFor(fake.isWaiting);
    fake.publish('order-1');
    await waitFor(() => received.length === 1);

    const stoppedAt = Date.now();
    await stop();

    expect(Date.now() - stoppedAt).toBeLessThan(500);
    expect(received).toEqual(['order-1']);
  });
});
