/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout';
import { FEATURE_SETTINGS_API_VERSION } from '../../../common/constants';

export const INFERENCE_SETTINGS_API_PATH = 'internal/search_inference_endpoints/settings';
export const PUBLIC_FEATURE_SETTINGS_API_PATH = 'api/model_management/feature_settings';
export const publicFeatureSettingPath = (featureId: string) =>
  `${PUBLIC_FEATURE_SETTINGS_API_PATH}/${encodeURIComponent(featureId)}`;
export const spacePath = (spaceId: string, path: string) => `s/${spaceId}/${path}`;
export const INFERENCE_FEATURES_API_PATH = 'internal/search_inference_endpoints/features';
export const REGION_POLICY_API_PATH = 'internal/search_inference_endpoints/region_policy';
export const getTestEndpointApiPath = (inferenceId: string) =>
  `internal/search_inference_endpoints/endpoints/${encodeURIComponent(inferenceId)}/_test`;
export const API_VERSION = '1';

export const COMMON_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'x-elastic-internal-origin': 'kibana',
  'Content-Type': 'application/json;charset=UTF-8',
  'elastic-api-version': API_VERSION,
} as const;

export const PUBLIC_FEATURE_SETTINGS_HEADERS = {
  'kbn-xsrf': 'some-xsrf-token',
  'Content-Type': 'application/json;charset=UTF-8',
  'elastic-api-version': FEATURE_SETTINGS_API_VERSION,
} as const;

export const FEATURE_PRIVILEGED_ROLE: KibanaRole = {
  elasticsearch: { cluster: ['manage_inference'], indices: [] },
  kibana: [
    {
      base: [],
      feature: { searchInferenceEndpoints: ['all'] },
      spaces: ['*'],
    },
  ],
};

export const FEATURE_MANAGE_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: { searchInferenceEndpoints: ['all'] },
      spaces: ['*'],
    },
  ],
};

export const FEATURE_READ_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: { searchInferenceEndpoints: ['read'] },
      spaces: ['*'],
    },
  ],
};

export const FEATURE_READ_WITH_ES_INFERENCE_ROLE: KibanaRole = {
  elasticsearch: { cluster: ['manage_inference'], indices: [] },
  kibana: [
    {
      base: [],
      feature: { searchInferenceEndpoints: ['read'] },
      spaces: ['*'],
    },
  ],
};

export const NO_INFERENCE_PRIVILEGE_ROLE: KibanaRole = {
  elasticsearch: { cluster: [], indices: [] },
  kibana: [
    {
      base: [],
      feature: { discover: ['read'] },
      spaces: ['*'],
    },
  ],
};

export const SAMPLE_FEATURES = {
  agentBuilderAnthropic: {
    feature_id: 'agent_builder',
    endpoints: [{ id: '.anthropic-claude-3.7-sonnet' }],
  },
  agentBuilderClaudeOpus: {
    feature_id: 'agent_builder',
    endpoints: [{ id: '.anthropic-claude-4.6-opus' }],
  },
  attackDiscoveryClaude: {
    feature_id: 'attack_discovery',
    endpoints: [{ id: '.eis-claude-3.7-sonnet' }],
  },
  agentBuilderWithParameters: {
    feature_id: 'agent_builder',
    endpoints: [
      {
        id: '.endpoint-a',
        parameters: { reasoning: { effort: 'high' } },
      },
    ],
  },
};
