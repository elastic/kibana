/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/server';

export { config } from './config';
export type { CloudIacProvisionerConfig } from './config';
export type { CloudIacProvisionerPluginSetup, CloudIacProvisionerPluginStart } from './types';
export {
  IacProvisionerConfigError,
  IacProvisionerRequestError,
  IacProvisionerUnavailableError,
} from './errors';
export type {
  IacProvisionerBlueprint,
  IacProvisionerIntegration,
  IacProvisionerPolicyTemplate,
  IacProvisionerRenderRequest,
  IacProvisionerRenderResponse,
} from '../common';

export const plugin = async (context: PluginInitializerContext) => {
  const { CloudIacProvisionerPlugin } = await import('./plugin');
  return new CloudIacProvisionerPlugin(context);
};
