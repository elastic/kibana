/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AgentBuilderPluginSetup } from '@kbn/agent-builder-plugin/server';
import type { FeaturesPluginSetup } from '@kbn/features-plugin/server';
import type { SearchInferenceEndpointsPluginStart } from '@kbn/search-inference-endpoints/server';

export interface NightshiftServerSetupDependencies {
  agentBuilder?: AgentBuilderPluginSetup;
  features: FeaturesPluginSetup;
}

export interface NightshiftServerStartDependencies {
  searchInferenceEndpoints?: SearchInferenceEndpointsPluginStart;
}

export type NightshiftServerSetup = Record<string, never>;

export type NightshiftServerStart = Record<string, never>;
