/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/server';

export type { CloudSetup, CloudStart } from './plugin';
export type {
  WorkloadIdentityService,
  WorkloadIdentityToken,
} from './workload_identity/workload_identity_client';
export { config } from './config';
export const plugin = async (initializerContext: PluginInitializerContext) => {
  const { CloudPlugin } = await import('./plugin');
  return new CloudPlugin(initializerContext);
};

export { getOnboardingToken } from './saved_objects';
