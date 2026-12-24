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
import { createConsumerIO, type EventsIO } from '../io';
import { createBroadcastMachine } from './machine';

/** ±20%, so the nodes retrying after a shared failure spread out. Transitions stay pure. */
const withJitter = ({ now, sleep }: Clock): Clock => ({
  now,
  sleep: (duration, signal) => sleep(duration * (0.8 + Math.random() * 0.4), signal),
});

export interface RunBroadcastParams extends Omit<DeliverParams, 'onHandlerTimeout'> {
  /** The node's operations, shared by its consumers. */
  readonly io: EventsIO;
  readonly topic: string;
  readonly consumer: string;
  readonly logger: Logger;
  /** Aborted when Kibana stops: the machine ends without running another action. */
  readonly signal: AbortSignal;
  readonly clock?: Clock;
  readonly counters?: DeliveryCounters;
  /** The node's start checkpoint: the consumer delivers the events after it. */
  readonly from: number;
}

/** Delivers the topic's events to the consumer until `signal` aborts, logging what each step did. */
export const runBroadcast = async ({
  io,
  handler,
  handlerTimeoutMs,
  topic,
  consumer,
  logger,
  signal,
  clock = withJitter(realClock),
  counters,
  from,
}: RunBroadcastParams): Promise<void> => {
  const { report, onHandlerTimeout } = createReporter({ topic, consumer, logger, counters });
  const consumerIO = createConsumerIO(io, { handler, handlerTimeoutMs, onHandlerTimeout });
  const machine = createBroadcastMachine({ io: consumerIO, topic, consumer, from });
  for await (const { event } of run(machine, clock, signal)) {
    report(event);
  }
};
