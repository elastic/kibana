/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { InitialEvent } from '@kbn/core-base-server-internal';
import type { Logger } from '@kbn/logging';
import { DELIVERY_COUNTERS, type DeliveryCounters } from './counters';
import type { DeliverParams } from './deliver';
import type { DeliveryEvent } from './events';

/** Let operators find every skipped event and slow handler in the logs. */
const SKIPPED_EVENT_TAGS = ['pubsub', 'skipped_event'];
const HANDLER_TIMEOUT_TAGS = ['pubsub', 'handler_timeout'];

export interface ReporterParams {
  readonly topic: string;
  readonly consumer: string;
  readonly logger: Logger;
  readonly counters?: DeliveryCounters;
}

export interface Reporter {
  /** Logs and counts what a step did. Never throws. */
  readonly report: (event: DeliveryEvent | InitialEvent) => void;
  /** Never throws: it runs in a timer, where a throw would be uncaught. */
  readonly onHandlerTimeout: DeliverParams['onHandlerTimeout'];
}

/** A failing logger or counter must not stop or restart delivery: what it failed to record is lost. */
const bestEffort = (record: () => void): void => {
  try {
    record();
  } catch {
    // Nowhere left to report it.
  }
};

/** Logs and counts what one consumer's machine does, whichever machine it is. */
export const createReporter = ({
  topic,
  consumer,
  logger,
  counters: { skippedEvents, handlerTimeouts } = DELIVERY_COUNTERS,
}: ReporterParams): Reporter => {
  const prefixed = (message: string) =>
    `Pubsub consumer "${consumer}" on topic "${topic}": ${message}`;
  const attributes = { 'kibana.pubsub.topic': topic, 'kibana.pubsub.consumer': consumer };
  return {
    report: (event) =>
      bestEffort(() => {
        switch (event.type) {
          case 'log':
            logger[event.level](prefixed(event.message));
            break;
          case 'skipped':
            logger.error(prefixed(event.message), { tags: SKIPPED_EVENT_TAGS });
            skippedEvents.add(1, { ...attributes, 'kibana.pubsub.skip.reason': event.reason });
            break;
        }
      }),
    onHandlerTimeout: ({ id }, timeoutMs) =>
      bestEffort(() => {
        logger.error(
          prefixed(
            `Handler still running on event "${id}" after ${
              timeoutMs / 1000
            }s; later events wait for it.`
          ),
          { tags: HANDLER_TIMEOUT_TAGS }
        );
        handlerTimeouts.add(1, attributes);
      }),
  };
};
