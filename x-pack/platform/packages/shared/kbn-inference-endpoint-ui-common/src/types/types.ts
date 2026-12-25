/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InferenceTaskType } from '@elastic/elasticsearch/lib/api/types';
import type { ApplicationStart } from '@kbn/core/public';
import type { CloudStart } from '@kbn/cloud-plugin/public';
import type { ConfigProperties, ConfigValue } from './dynamic_config/types';

interface ConfigEntry extends ConfigProperties {
  key: string;
}

export * from './dynamic_config/types';

// Temporary: remove once the InferenceTaskType in @elastic/elasticsearch includes 'decision'.
export type EisTaskType = InferenceTaskType | 'decision';

export type Map = Record<string, string>;

export interface ConfigEntryView extends ConfigEntry {
  isValid: boolean;
  validationErrors: string[];
  value: ConfigValue;
}

export type { InferenceProvider } from '@kbn/inference-common';
export { INFERENCE_ENDPOINT_INTERNAL_API_VERSION } from '@kbn/inference-common';

interface AdaptiveAllocations {
  max_number_of_allocations?: number;
  [key: string]: unknown;
}

interface ProviderConfig {
  adaptive_allocations?: AdaptiveAllocations;
  max_number_of_allocations?: number;
  headers?: Record<string, string>;
  [key: string]: unknown;
}

export interface Config {
  taskType: string;
  taskTypeConfig?: Record<string, unknown>;
  inferenceId: string;
  provider: string;
  providerConfig?: ProviderConfig;
  contextWindowLength?: number;
  temperature?: number;
  maxTokens?: number;
  headers?: Map;
}

export interface Secrets {
  providerSecrets?: Record<string, unknown>;
}

export interface InferenceEndpoint {
  config: Config;
  secrets: Secrets;
}

// Helper function to check if an object is a Record<string, string> - supports custom headers
export function isMapWithStringValues(value: unknown): value is Map {
  return (
    typeof value === 'object' &&
    value !== null &&
    Array.isArray(value) === false &&
    Object.values(value).every((v) => typeof v === 'string')
  );
}

export function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string');
}

export interface InferenceEndpointUiCommonPluginStartDependencies {
  application: ApplicationStart;
  cloud?: CloudStart;
}
