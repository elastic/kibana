/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { realClock, run, type Clock } from '@kbn/core-base-server-internal';
import type { Logger } from '@kbn/logging';
import type { DeliveryCounters } from '../../delivery/counters';
import type { DeliverParams } from '../../delivery/deliver';
import { createReporter } from '../../delivery/report';
import type { SupervisedMachine } from '../../delivery/supervisor';
import { createConsumerIO, type EventsIO } from '../io';
import { createBroadcastMachine } from './machine';
import type { State } from './state';

/** ±20%, so the nodes retrying after a shared failure spread out. Transitions stay pure. */
const withJitter = ({ now, sleep }: Clock): Clock => ({
  now,
  sleep: (duration, signal) => sleep(duration * (0.8 + Math.random() * 0.4), signal),
});

export interface BroadcastDrainParams extends Omit<DeliverParams, 'onHandlerTimeout'> {
  /** The node's operations, shared by its consumers. */
  readonly io: EventsIO;
  readonly topic: string;
  readonly consumer: string;
  readonly logger: Logger;
  readonly clock?: Clock;
  readonly counters?: DeliveryCounters;
  /** The node's start checkpoint: the consumer delivers the events after it. */
  readonly from: number;
}

/**
 * Delivers the topic's events to one consumer, logging what each step did. A run that crashes is
 * restarted where it stopped, not at the node's start checkpoint.
 */
export const createBroadcastDrain = ({
  io,
  handler,
  handlerTimeoutMs,
  topic,
  consumer,
  logger,
  clock = withJitter(realClock),
  counters,
  from,
}: BroadcastDrainParams): SupervisedMachine => {
  const { report, onHandlerTimeout } = createReporter({ topic, consumer, logger, counters });
  const consumerIO = createConsumerIO(io, { handler, handlerTimeoutMs, onHandlerTimeout });
  let lastState: State | undefined;

  return {
    topic,
    consumer,
    run: async (signal) => {
      const machine = createBroadcastMachine({ io: consumerIO, topic, consumer, from, lastState });
      for await (const { state, event } of run(machine, clock, signal)) {
        lastState = state;
        report(event);
      }
    },
  };
};
