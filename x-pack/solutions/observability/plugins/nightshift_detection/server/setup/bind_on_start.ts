/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { OnStart } from '@kbn/core-di';
import { CoreStart } from '@kbn/core-di-server';
import { NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG } from '@kbn/nightshift-shared';
import type { ContainerModuleLoadOptions } from 'inversify';
import { NightshiftSpaceGate } from '../lib/spaces/nightshift_space_gate';
import { StrategyCatalog } from '../lib/strategies/strategy_catalog';

/**
 * Start-time work of the plugin: later phases add their initialisation here. `OnStart` is not
 * awaited, so async work added here must catch its own errors.
 */
export function bindOnStart({ bind }: ContainerModuleLoadOptions): void {
  // Resolving the catalog here makes a duplicate strategy id fail at start rather than at the
  // first tick.
  bind(OnStart).toResolvedValue((_catalog: StrategyCatalog) => () => {}, [StrategyCatalog]);

  // The flag is read asynchronously, so the gate follows it from start: a route checked before the
  // first value refuses every space but the default one.
  bind(OnStart).toResolvedValue(
    (featureFlags, spaceGate) => () => {
      spaceGate.followMultiSpaceFlag(
        featureFlags.getBooleanValue$(NIGHTSHIFT_MULTI_SPACE_ENABLED_FLAG, false)
      );
    },
    [CoreStart('featureFlags'), NightshiftSpaceGate]
  );
}
