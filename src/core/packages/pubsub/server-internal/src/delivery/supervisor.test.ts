/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { virtualClock, type Clock } from '@kbn/core-base-server-internal';
import { loggerMock } from '@kbn/logging-mocks';
import { RESTART_DELAY_RESET_MS, supervise, type SupervisedMachine } from './supervisor';

const AUDIT = { topic: 'orders', consumer: 'auditPlugin.audit' };
const BILLING = { topic: 'orders', consumer: 'billingPlugin.billing' };

/**
 * What a machine does on each start: crash at once, run for some time and crash, end on its own,
 * or run until its signal aborts (the default once the script is used up).
 */
type Run = 'crash' | { readonly crashAfterMs: number } | 'end' | 'run';

const settle = async () => {
  for (let turn = 0; turn < 10; turn++) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
};

const createHarness = ({
  scripts = {},
  clock = virtualClock(),
  aborted = false,
}: {
  scripts?: Record<string, readonly Run[]>;
  clock?: Clock & { readonly advance?: (duration: number) => void };
  /** Kibana stopped before the machines were handed over. */
  aborted?: boolean;
} = {}) => {
  const remaining = new Map(Object.entries(scripts).map(([id, runs]) => [id, [...runs]]));
  const starts: Array<{ readonly consumer: string; readonly at: number }> = [];
  const signals = new Map<string, AbortSignal>();
  const lifetime = new AbortController();
  if (aborted) {
    lifetime.abort();
  }
  const logger = loggerMock.create();
  const restarts = { add: jest.fn() };

  const machineFor = (key: typeof AUDIT): SupervisedMachine => ({
    ...key,
    run: async (signal) => {
      starts.push({ consumer: key.consumer, at: clock.now() });
      signals.set(key.consumer, signal);
      const next = remaining.get(key.consumer)?.shift() ?? 'run';
      if (next === 'crash') {
        throw new Error('boom');
      }
      if (next === 'end') {
        return;
      }
      if (next !== 'run') {
        clock.advance?.(next.crashAfterMs);
        throw new Error('boom');
      }
      await new Promise<void>((resolve) => signal.addEventListener('abort', () => resolve()));
    },
  });

  const superviseAll = () =>
    supervise({
      machines: [machineFor(AUDIT), machineFor(BILLING)],
      logger,
      signal: lifetime.signal,
      clock,
      counters: { restarts },
    });
  return { superviseAll, starts, signals, lifetime, logger, restarts };
};

describe('supervise', () => {
  it('runs every machine', async () => {
    const { superviseAll, starts } = createHarness();

    superviseAll();
    await settle();

    expect(starts.map(({ consumer }) => consumer)).toEqual([AUDIT.consumer, BILLING.consumer]);
  });

  it('restarts a crashing machine after a growing delay, reports each crash, and leaves the others running', async () => {
    const { superviseAll, starts, logger, restarts } = createHarness({
      scripts: { [AUDIT.consumer]: ['crash', 'crash', 'crash'] },
    });

    superviseAll();
    await settle();

    expect(
      starts.filter(({ consumer }) => consumer === AUDIT.consumer).map(({ at }) => at)
    ).toEqual([0, 1_000, 3_000, 7_000]);
    expect(starts.filter(({ consumer }) => consumer === BILLING.consumer)).toHaveLength(1);
    expect(logger.error).toHaveBeenCalledTimes(3);
    expect(logger.error).toHaveBeenLastCalledWith(
      'Pubsub consumer "auditPlugin.audit" on topic "orders": delivery crashed: boom. Restarting in 4s.',
      { tags: ['pubsub', 'machine_crashed'] }
    );
    expect(restarts.add).toHaveBeenCalledTimes(3);
    expect(restarts.add).toHaveBeenCalledWith(1, {
      'kibana.pubsub.topic': 'orders',
      'kibana.pubsub.consumer': 'auditPlugin.audit',
    });
  });

  it('caps the restart delay at a minute', async () => {
    const { superviseAll, starts } = createHarness({
      scripts: { [AUDIT.consumer]: Array<Run>(9).fill('crash') },
    });

    superviseAll();
    await settle();

    const audit = starts.filter(({ consumer }) => consumer === AUDIT.consumer);
    const delays = audit.slice(1).map(({ at }, index) => at - audit[index].at);
    expect(delays).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60].map((seconds) => seconds * 1_000));
  });

  it('starts over from the initial delay after a machine ran for a while', async () => {
    const { superviseAll, starts } = createHarness({
      scripts: {
        [AUDIT.consumer]: ['crash', 'crash', { crashAfterMs: RESTART_DELAY_RESET_MS }],
      },
    });

    superviseAll();
    await settle();

    expect(
      starts.filter(({ consumer }) => consumer === AUDIT.consumer).map(({ at }) => at)
    ).toEqual([0, 1_000, 3_000, 3_000 + RESTART_DELAY_RESET_MS + 1_000]);
  });

  it('restarts a machine that ended before Kibana stopped', async () => {
    const { superviseAll, starts, logger } = createHarness({
      scripts: { [AUDIT.consumer]: ['end'] },
    });

    superviseAll();
    await settle();

    expect(starts.filter(({ consumer }) => consumer === AUDIT.consumer)).toHaveLength(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('the machine ended before Kibana stopped'),
      expect.anything()
    );
  });

  it('ends every machine when Kibana stops, and restarts none', async () => {
    const waitingClock: Clock = {
      now: () => 0,
      sleep: (_duration, signal) =>
        new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve())),
    };
    const { superviseAll, starts, signals, lifetime, logger } = createHarness({
      clock: waitingClock,
      scripts: { [AUDIT.consumer]: ['crash'] },
    });
    superviseAll();
    await settle();

    lifetime.abort();
    await settle();

    expect(signals.get(BILLING.consumer)?.aborted).toBe(true);
    expect(starts.map(({ consumer }) => consumer)).toEqual([AUDIT.consumer, BILLING.consumer]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it('starts no machine once Kibana stopped', async () => {
    const { superviseAll, starts } = createHarness({ aborted: true });

    superviseAll();
    await settle();

    expect(starts).toEqual([]);
  });
});
