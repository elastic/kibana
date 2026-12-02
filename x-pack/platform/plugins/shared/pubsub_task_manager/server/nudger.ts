/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/logging';
import type { TaskManagerStartContract } from '@kbn/task-manager-plugin/server';
import { TaskAlreadyRunningError } from '@kbn/task-manager-plugin/server';
import { getTaskId } from './consumer_task';

export type Nudge = (topic: string) => void;

/**
 * Asks Task Manager to run the tasks of a topic's consumers now. Best effort: a task that is
 * already running, or a failed request, is left to the safety-net interval.
 */
export const createNudge = ({
  consumers,
  taskManager,
  logger,
}: {
  consumers: ReadonlyArray<{ topic: string; consumer: string }>;
  taskManager: Pick<TaskManagerStartContract, 'runSoon'>;
  logger: Logger;
}): Nudge => {
  const taskIdsByTopic = consumers.reduce((byTopic, consumer) => {
    byTopic.set(consumer.topic, [...(byTopic.get(consumer.topic) ?? []), getTaskId(consumer)]);
    return byTopic;
  }, new Map<string, readonly string[]>());

  return (topic) => {
    (taskIdsByTopic.get(topic) ?? []).forEach((taskId) => {
      taskManager.runSoon(taskId, { requestImmediateClaim: true }).catch((error: Error) => {
        if (!(error instanceof TaskAlreadyRunningError)) {
          logger.debug(`Could not nudge pubsub task "${taskId}": ${error.message}`);
        }
      });
    });
  };
};
