/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CloudStart } from '@kbn/cloud-plugin/server';
import type { SecurityPluginStart } from '@kbn/security-plugin/server';

export interface ServerlessServerSetup {
  setupProjectSettings(keys: string[]): void;
}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface ServerlessServerStart {}

// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface ServerlessServerSetupDependencies {}

export interface ServerlessServerStartDependencies {
  cloud: CloudStart;
  security?: SecurityPluginStart;
}
