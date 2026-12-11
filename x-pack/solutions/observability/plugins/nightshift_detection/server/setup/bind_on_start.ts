/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';
import { Logger as LoggerToken, OnStart, PluginStart } from '@kbn/core-di';
import type { WorkflowsExtensionsServerPluginStart } from '@kbn/workflows-extensions/server';
import type { ContainerModuleLoadOptions } from 'inversify';
import { StrategyCatalog } from '../lib/strategies/strategy_catalog';
import { removeGlobalDetectionsLearningWorkflow } from '../lib/workflows/remove_global_detections_learning';

/**
 * Start-time work of the plugin: later phases add their initialisation here. `OnStart` is not
 * awaited, so async work added here must catch its own errors.
 */
export function bindOnStart({ bind }: ContainerModuleLoadOptions): void {
  // Resolving the catalog here makes a duplicate strategy id fail at start rather than at the
  // first tick. The global learning document is removed so only the per-space bound copy runs.
  bind(OnStart).toResolvedValue(
    (
      _catalog: StrategyCatalog,
      workflowsExtensions: WorkflowsExtensionsServerPluginStart,
      logger: Logger
    ) =>
      () => {
        void removeGlobalDetectionsLearningWorkflow({ workflowsExtensions, logger });
      },
    [
      StrategyCatalog,
      PluginStart<WorkflowsExtensionsServerPluginStart>('workflowsExtensions'),
      LoggerToken,
    ]
  );
}
