/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializer } from '@kbn/core/public';
import { NotificationCenterUiPlugin } from './plugin';
import type {
  NotificationCenterUiSetup,
  NotificationCenterUiStart,
  SetupDeps,
  StartDeps,
} from './types';

export const plugin: PluginInitializer<
  NotificationCenterUiSetup,
  NotificationCenterUiStart,
  SetupDeps,
  StartDeps
> = () => new NotificationCenterUiPlugin();

export type { NotificationCenterUiSetup, NotificationCenterUiStart } from './types';
