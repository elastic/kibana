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

/** The delivery machine of one consumer of one topic. */
export interface SupervisedMachine {
  readonly topic: string;
  /** The scoped consumer name, `${pluginId}.${consumer}`. */
  readonly consumer: string;
  /**
   * Runs the machine until `signal` aborts. A rejection is a crash, and so is an end before the
   * abort. Each restart calls it again: where to resume is the machine's to decide.
   */
  readonly run: (signal: AbortSignal) => Promise<void>;
}

export interface SuperviseParams {
  readonly machines: readonly SupervisedMachine[];
  readonly logger: Logger;
  /** Aborted when Kibana stops: every machine ends, and none restarts. */
  readonly signal: AbortSignal;
  readonly clock?: Clock;
  readonly counters?: SupervisorCounters;
}

/** Runs every machine until Kibana stops, restarting a crashed one with a growing delay. */
export const supervise = ({
  machines,
  logger,
  signal,
  clock = realClock,
  counters: { restarts } = SUPERVISOR_COUNTERS,
}: SuperviseParams): void => {
  const keepRunning = async (machine: SupervisedMachine, crashes = 0): Promise<void> => {
    const { topic, consumer } = machine;
    const startedAt = clock.now();
    const result = await attempt(() => machine.run(signal), clock.now);
    if (signal.aborted) {
      return;
    }

    const error = result.ok ? new Error('the machine ended before Kibana stopped') : result.error;
    const count = result.completedAt - startedAt >= RESTART_DELAY_RESET_MS ? 1 : crashes + 1;
    const delay = restartDelayFor(count);
    logger.error(
      `Pubsub consumer "${consumer}" on topic "${topic}": delivery crashed: ${
        error.message
      }. Restarting in ${delay / 1000}s.`,
      { tags: MACHINE_CRASHED_TAGS }
    );
    restarts.add(1, { 'kibana.pubsub.topic': topic, 'kibana.pubsub.consumer': consumer });
    await clock.sleep(delay, signal);
    if (signal.aborted) {
      return;
    }
    return keepRunning(machine, count);
  };

  if (signal.aborted) {
    return;
  }
  machines.forEach((machine) => {
    void keepRunning(machine);
  });
};
