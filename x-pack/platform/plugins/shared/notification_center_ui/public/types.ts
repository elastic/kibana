/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SecurityPluginSetup } from '@kbn/security-plugin-types-public';
import type { SharePluginSetup, SharePluginStart } from '@kbn/share-plugin/public';

export interface SetupDeps {
  share: SharePluginSetup;
  security?: SecurityPluginSetup;
}

export interface StartDeps {
  share: SharePluginStart;
}

export type NotificationCenterUiSetup = Record<string, never>;

export type NotificationCenterUiStart = Record<string, never>;
