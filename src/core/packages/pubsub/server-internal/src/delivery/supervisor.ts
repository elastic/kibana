/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { attempt, realClock, type Clock } from '@kbn/core-base-server-internal';
import type { Logger } from '@kbn/logging';
import { metrics, ValueType, type Counter } from '@opentelemetry/api';

const INITIAL_RESTART_DELAY_MS = 1_000;
const MAX_RESTART_DELAY_MS = 60_000;
/** A machine that ran this long before crashing restarts after the initial delay again. */
export const RESTART_DELAY_RESET_MS = 5 * 60_000;

/** 1, 2, 4… seconds, capped at 60. */
export const restartDelayFor = (crashes: number): number =>
  Math.min(INITIAL_RESTART_DELAY_MS * 2 ** (crashes - 1), MAX_RESTART_DELAY_MS);

/** Let operators find every crashed machine in the logs. */
const MACHINE_CRASHED_TAGS = ['pubsub', 'machine_crashed'];

export interface SupervisorCounters {
  readonly restarts: Counter;
}

export const SUPERVISOR_COUNTERS: SupervisorCounters = {
  restarts: metrics
    .getMeter('kibana.pubsub')
    .createCounter('kibana.pubsub.consumer.machine.restarts', {
      description:
        'Delivery machines of a pubsub consumer restarted after a crash (a bug in the machine)',
      unit: '{restart}',
      valueType: ValueType.INT,
    }),
};

/** One consumer of one topic: the unit the supervisor runs one machine for. */
export interface SubscriptionKey {
  readonly topic: string;
  /** The scoped consumer name, `${pluginId}.${consumer}`. */
  readonly consumer: string;
}

export interface SupervisorParams<TKey extends SubscriptionKey> {
  /** Runs the key's machine until `signal` aborts. A rejection is a crash. */
  readonly run: (key: TKey, signal: AbortSignal) => Promise<void>;
  readonly logger: Logger;
  /** Aborted when Kibana stops: every machine ends, and none restarts. */
  readonly signal: AbortSignal;
  readonly clock?: Clock;
  readonly counters?: SupervisorCounters;
}

export interface Supervisor<TKey extends SubscriptionKey> {
  /**
   * Runs one machine per key this node owns: starts the machines of new keys, and stops the
   * machines of keys no longer in `keys`. Keys are told apart by consumer and topic.
   */
  readonly setOwnedKeys: (keys: readonly TKey[]) => void;
}

const idOf = ({ topic, consumer }: SubscriptionKey): string => `${consumer}:${topic}`;

/** Keeps one machine running per owned key, restarting it with a growing delay when it crashes. */
export const createSupervisor = <TKey extends SubscriptionKey>({
  run,
  logger,
  signal,
  clock = realClock,
  counters: { restarts } = SUPERVISOR_COUNTERS,
}: SupervisorParams<TKey>): Supervisor<TKey> => {
  const running = new Map<string, AbortController>();

  const supervise = async (key: TKey, keySignal: AbortSignal, crashes = 0): Promise<void> => {
    const startedAt = clock.now();
    const result = await attempt(() => run(key, keySignal), clock.now);
    if (keySignal.aborted) {
      return;
    }

    const error = result.ok
      ? new Error('the machine ended while its key was still owned')
      : result.error;
    const count = result.completedAt - startedAt >= RESTART_DELAY_RESET_MS ? 1 : crashes + 1;
    const delay = restartDelayFor(count);
    logger.error(
      `Pubsub consumer "${key.consumer}" on topic "${key.topic}": delivery crashed: ${
        error.message
      }. Restarting in ${delay / 1000}s.`,
      { tags: MACHINE_CRASHED_TAGS }
    );
    restarts.add(1, { 'kibana.pubsub.topic': key.topic, 'kibana.pubsub.consumer': key.consumer });
    await clock.sleep(delay, keySignal);
    if (keySignal.aborted) {
      return;
    }
    return supervise(key, keySignal, count);
  };

  const start = (key: TKey) => {
    const controller = new AbortController();
    running.set(idOf(key), controller);
    void supervise(key, AbortSignal.any([signal, controller.signal]));
  };

  return {
    setOwnedKeys: (keys) => {
      if (signal.aborted) {
        return;
      }
      const owned = new Map(keys.map((key) => [idOf(key), key]));
      [...running.entries()]
        .filter(([id]) => !owned.has(id))
        .forEach(([id, controller]) => {
          controller.abort();
          running.delete(id);
        });
      [...owned.entries()].filter(([id]) => !running.has(id)).forEach(([, key]) => start(key));
    },
  };
};
