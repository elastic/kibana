/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { schema } from '@kbn/config-schema';
import type { Logger } from '@kbn/logging';
import type { PubSubDurableConsumer } from '@kbn/core/server';
import type { TaskManagerSetupContract } from '@kbn/task-manager-plugin/server';

/** Runs each task even without a nudge, so an event whose nudge was lost still gets delivered. */
export const SAFETY_NET_INTERVAL = '10s';
export const FAILURE_DELAY_MS = 5_000;

export const getTaskType = (consumer: string): string => `pubsub:${consumer}`;
export const getTaskId = ({ topic, consumer }: { topic: string; consumer: string }): string =>
  `pubsub:${consumer}:${topic}`;

/** The task keeps no state: the cursor lives in Core. Without `runAt`, the interval applies. */
interface ConsumerRunResult {
  readonly state: Record<string, never>;
  readonly runAt?: Date;
}

/** Runs one batch, then picks the next run: now if events are left, later if the handler failed. */
export const runConsumerBatch = async ({
  consumer,
  signal,
  logger,
  now = () => new Date(),
}: {
  consumer: PubSubDurableConsumer;
  signal: AbortSignal;
  logger: Logger;
  now?: () => Date;
}): Promise<ConsumerRunResult> => {
  const { hasMore, error, lostCursor } = await consumer.processBatch({ signal });

  if (error) {
    logger.warn(
      `Pubsub consumer "${consumer.consumer}" failed on topic "${consumer.topic}", retrying in ${FAILURE_DELAY_MS}ms: ${error.message}`
    );
    return { state: {}, runAt: new Date(now().getTime() + FAILURE_DELAY_MS) };
  }

  return hasMore && !lostCursor ? { state: {}, runAt: now() } : { state: {} };
};

/**
 * Registers the task type of one consumer. Task Manager only accepts task types during setup, so
 * the consumer is looked up by topic when a task runs, once Core has started.
 */
export const registerConsumerTaskType = ({
  taskManager,
  consumer,
  getConsumer,
  logger,
}: {
  taskManager: Pick<TaskManagerSetupContract, 'registerTaskDefinitions'>;
  consumer: string;
  getConsumer: (topic: string) => PubSubDurableConsumer | undefined;
  logger: Logger;
}): void => {
  taskManager.registerTaskDefinitions({
    [getTaskType(consumer)]: {
      title: `Pubsub consumer ${consumer}`,
      paramsSchema: schema.object({ topic: schema.string({ maxLength: 256 }) }),
      createTaskRunner: ({ taskInstance, signal }) => ({
        run: async () => {
          const topic: string = taskInstance.params.topic;
          const durableConsumer = getConsumer(topic);
          if (!durableConsumer) {
            logger.debug(`Pubsub consumer "${consumer}" is not served on topic "${topic}".`);
            return { state: {} };
          }

          return runConsumerBatch({ consumer: durableConsumer, signal, logger });
        },
      }),
    },
  });
};
