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
import { createSupervisor, RESTART_DELAY_RESET_MS, type SubscriptionKey } from './supervisor';

const AUDIT: SubscriptionKey = { topic: 'orders', consumer: 'auditPlugin.audit' };
const BILLING: SubscriptionKey = { topic: 'orders', consumer: 'billingPlugin.billing' };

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
}: {
  scripts?: Record<string, readonly Run[]>;
  clock?: Clock & { readonly advance?: (duration: number) => void };
} = {}) => {
  const remaining = new Map(Object.entries(scripts).map(([id, runs]) => [id, [...runs]]));
  const starts: Array<{ readonly consumer: string; readonly at: number }> = [];
  const signals = new Map<string, AbortSignal>();
  const lifetime = new AbortController();
  const logger = loggerMock.create();
  const restarts = { add: jest.fn() };

  const run = async ({ consumer }: SubscriptionKey, signal: AbortSignal): Promise<void> => {
    starts.push({ consumer, at: clock.now() });
    signals.set(consumer, signal);
    const next = remaining.get(consumer)?.shift() ?? 'run';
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
  };

  const supervisor = createSupervisor({
    run,
    logger,
    signal: lifetime.signal,
    clock,
    counters: { restarts },
  });
  return { supervisor, starts, signals, lifetime, logger, restarts };
};

describe('supervisor', () => {
  it('runs one machine per owned key', async () => {
    const { supervisor, starts } = createHarness();

    supervisor.setOwnedKeys([AUDIT, BILLING, AUDIT]);
    await settle();

    expect(starts.map(({ consumer }) => consumer)).toEqual([AUDIT.consumer, BILLING.consumer]);
  });

  it('restarts a crashing machine after a growing delay, and reports each crash', async () => {
    const { supervisor, starts, logger, restarts } = createHarness({
      scripts: { [AUDIT.consumer]: ['crash', 'crash', 'crash'] },
    });

    supervisor.setOwnedKeys([AUDIT]);
    await settle();

    expect(starts.map(({ at }) => at)).toEqual([0, 1_000, 3_000, 7_000]);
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
    const { supervisor, starts } = createHarness({
      scripts: { [AUDIT.consumer]: Array<Run>(9).fill('crash') },
    });

    supervisor.setOwnedKeys([AUDIT]);
    await settle();

    const delays = starts.slice(1).map(({ at }, index) => at - starts[index].at);
    expect(delays).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60].map((seconds) => seconds * 1_000));
  });

  it('starts over from the initial delay after a machine ran for a while', async () => {
    const { supervisor, starts } = createHarness({
      scripts: {
        [AUDIT.consumer]: ['crash', 'crash', { crashAfterMs: RESTART_DELAY_RESET_MS }],
      },
    });

    supervisor.setOwnedKeys([AUDIT]);
    await settle();

    expect(starts.map(({ at }) => at)).toEqual([
      0,
      1_000,
      3_000,
      3_000 + RESTART_DELAY_RESET_MS + 1_000,
    ]);
  });

  it('restarts a machine that ended while its key was still owned', async () => {
    const { supervisor, starts, logger } = createHarness({
      scripts: { [AUDIT.consumer]: ['end'] },
    });

    supervisor.setOwnedKeys([AUDIT]);
    await settle();

    expect(starts).toHaveLength(2);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('the machine ended while its key was still owned'),
      expect.anything()
    );
  });

  it('stops the machine of a key it no longer owns, and leaves the others running', async () => {
    const { supervisor, starts, signals } = createHarness();
    supervisor.setOwnedKeys([AUDIT, BILLING]);
    await settle();

    supervisor.setOwnedKeys([BILLING]);
    await settle();

    expect(signals.get(AUDIT.consumer)?.aborted).toBe(true);
    expect(signals.get(BILLING.consumer)?.aborted).toBe(false);
    expect(starts).toHaveLength(2);
  });

  it('starts only the machines of new keys', async () => {
    const { supervisor, starts } = createHarness();
    supervisor.setOwnedKeys([AUDIT]);
    await settle();

    supervisor.setOwnedKeys([AUDIT, BILLING]);
    await settle();

    expect(starts.map(({ consumer }) => consumer)).toEqual([AUDIT.consumer, BILLING.consumer]);
  });

  it('ends every machine when Kibana stops, and restarts none', async () => {
    const waitingClock: Clock = {
      now: () => 0,
      sleep: (_duration, signal) =>
        new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve())),
    };
    const { supervisor, starts, signals, lifetime, logger } = createHarness({
      clock: waitingClock,
      scripts: { [AUDIT.consumer]: ['crash'] },
    });
    supervisor.setOwnedKeys([AUDIT, BILLING]);
    await settle();

    lifetime.abort();
    await settle();
    supervisor.setOwnedKeys([AUDIT, BILLING, { topic: 'invoices', consumer: 'auditPlugin.audit' }]);
    await settle();

    expect(signals.get(BILLING.consumer)?.aborted).toBe(true);
    expect(starts.map(({ consumer }) => consumer)).toEqual([AUDIT.consumer, BILLING.consumer]);
    expect(logger.error).toHaveBeenCalledTimes(1);
  });
});
