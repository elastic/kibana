/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializerContext } from '@kbn/core/server';
import type { InferenceManagementPluginSetup, InferenceManagementPluginStart } from './types';

export { config } from './config';
export {
  normalizeConnectorFeatureIds,
  resolveFeatureIdFromFeatures,
} from './lib/resolve_feature_id_from_features';

export async function plugin(initializerContext: PluginInitializerContext) {
  const { InferenceManagementPlugin } = await import('./plugin');
  return new InferenceManagementPlugin(initializerContext);
}

export type {
  InferenceManagementPluginSetup,
  InferenceManagementPluginStart,
  InferenceFeatureConfig,
  RecommendedEndpoint,
  RecommendedEndpointInput,
  RegisteredInferenceFeature,
  RegisterResult,
  InferenceFeatureRegistryContract,
  InferenceFeatureRegistryStartContract,
  InferenceEndpointsContract,
  ResolvedInferenceEndpoints,
} from './types';

/** @deprecated Use `InferenceManagementPluginSetup`. */
export type SearchInferenceEndpointsPluginSetup = InferenceManagementPluginSetup;
/** @deprecated Use `InferenceManagementPluginStart`. */
export type SearchInferenceEndpointsPluginStart = InferenceManagementPluginStart;
