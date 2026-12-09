/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  PluginConfigDescriptor,
  PluginInitializer,
  PluginInitializerContext,
} from '@kbn/core/server';
import type { InferenceConfig } from './config';
import { configSchema } from './config';
import type {
  InferenceServerClient,
  InferenceServerSetup,
  InferenceServerStart,
  InferenceSetupDependencies,
  InferenceStartDependencies,
} from './types';

export type { InferenceServerClient, InferenceServerSetup, InferenceServerStart };
export type { InferenceEndpoint } from './util/get_inference_endpoints';
export type { TokenBudgetScope, TokenBudgetStatus } from './token_budget';

export {
  naturalLanguageToEsql,
  EsqlDocumentBase,
  runAndValidateEsqlQuery,
} from './tasks/nl_to_esql';

export const plugin: PluginInitializer<
  InferenceServerSetup,
  InferenceServerStart,
  InferenceSetupDependencies,
  InferenceStartDependencies
> = async (pluginInitializerContext: PluginInitializerContext<InferenceConfig>) => {
  const { InferencePlugin } = await import('./plugin');
  return new InferencePlugin(pluginInitializerContext);
};

export const config: PluginConfigDescriptor<InferenceConfig> = {
  schema: configSchema,
};
