/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceTaskType } from '@elastic/elasticsearch/lib/api/types';

export const FEATURE_ID = 'searchInferenceEndpoints';
export const PLUGIN_NAME = 'Inference Endpoints';
export const INFERENCE_ENDPOINTS_APP_ID = 'inference_endpoints';
export const MODEL_SETTINGS_APP_ID = 'model_settings';
export const MANAGEMENT_APP_PATH = `/modelManagement/${MODEL_SETTINGS_APP_ID}`;

export const ELASTIC_INFERENCE_SERVICE_APP_ID = 'elastic_inference_service';

export const INFERENCE_CONNECTORS_QUERY_KEY = 'inferenceConnectorsQueryKey';
export const INFERENCE_ENDPOINTS_QUERY_KEY = 'inferenceEndpointsQueryKey';
export const INFERENCE_FEATURES_QUERY_KEY = 'inferenceFeaturesQueryKey';
export const TRAINED_MODEL_STATS_QUERY_KEY = 'trainedModelStats';
export const INFERENCE_SETTINGS_QUERY_KEY = 'inferenceSettingsQueryKey';
export const REGION_POLICY_QUERY_KEY = 'regionPolicyQueryKey';

export const INFERENCE_SETTINGS_SO_TYPE = 'inference-settings';
export const INFERENCE_SETTINGS_NAMESPACE_TYPE = 'single';
export const INFERENCE_SETTINGS_ID = 'default';

export enum ROUTE_VERSIONS {
  v1 = '1',
}

/** Kibana only accepts '2023-10-31' for public routes, and dev mode rejects any other version at startup. */
export const FEATURE_SETTINGS_API_VERSION = '2023-10-31';

export const NO_DEFAULT_MODEL = 'NO_DEFAULT_MODEL';

export const CHAT_COMPLETION_TASK_TYPE = 'chat_completion';

export const TESTABLE_TASK_TYPES = [
  'chat_completion',
  'completion',
  'text_embedding',
  'embedding',
  'sparse_embedding',
  'rerank',
] as const satisfies readonly InferenceTaskType[];

export const INFERENCE_UI_CAPABILITIES = {
  show: 'show',
  manage: 'manage',
} as const;
