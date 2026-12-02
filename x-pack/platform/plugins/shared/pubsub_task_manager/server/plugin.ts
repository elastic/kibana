/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  CoreSetup,
  CoreStart,
  Logger,
  Plugin,
  PluginInitializerContext,
  PubSubDurableConsumer,
} from '@kbn/core/server';
import type {
  TaskManagerSetupContract,
  TaskManagerStartContract,
} from '@kbn/task-manager-plugin/server';
import {
  SAFETY_NET_INTERVAL,
  getTaskId,
  getTaskType,
  registerConsumerTaskType,
} from './consumer_task';
import { createNudge, type Nudge } from './nudger';

interface SetupDeps {
  taskManager: TaskManagerSetupContract;
}

interface StartDeps {
  taskManager: TaskManagerStartContract;
}

export class PubSubTaskManagerPlugin implements Plugin<void, void, SetupDeps, StartDeps> {
  private readonly logger: Logger;
  private consumers: readonly PubSubDurableConsumer[] = [];
  private nudge: Nudge | undefined;

  constructor(initializerContext: PluginInitializerContext) {
    this.logger = initializerContext.logger.get();
  }

  public setup(core: CoreSetup, { taskManager }: SetupDeps) {
    const registeredConsumers = new Set<string>();

    core.pubsub.registerDurableDelegate({
      onSubscribe: ({ consumer }) => {
        if (registeredConsumers.has(consumer)) {
          return;
        }
        registeredConsumers.add(consumer);
        registerConsumerTaskType({
          taskManager,
          consumer,
          getConsumer: (topic) =>
            this.consumers.find((served) => served.topic === topic && served.consumer === consumer),
          logger: this.logger,
        });
      },
      onStart: (consumers) => {
        this.consumers = consumers;
      },
      onPublish: (topic) => this.nudge?.(topic),
    });
  }

  public start(_core: CoreStart, { taskManager }: StartDeps) {
    this.nudge = createNudge({ consumers: this.consumers, taskManager, logger: this.logger });

    this.consumers.forEach(({ topic, consumer }) => {
      taskManager
        .ensureScheduled({
          id: getTaskId({ topic, consumer }),
          taskType: getTaskType(consumer),
          schedule: { interval: SAFETY_NET_INTERVAL },
          params: { topic },
          state: {},
        })
        .catch((error: Error) => {
          this.logger.error(
            `Could not schedule pubsub consumer "${consumer}" on topic "${topic}": ${error.message}`
          );
        });
    });
  }

  public stop() {}
}
