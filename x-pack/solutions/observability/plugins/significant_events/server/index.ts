/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginConfigDescriptor, PluginInitializerContext } from '@kbn/core/server';
import { ConfigSchema } from './config';

export const config: PluginConfigDescriptor = {
  schema: ConfigSchema,
};

export const plugin = async (ctx: PluginInitializerContext) => {
  const { SignificantEventsPlugin } = await import('./plugin');
  return new SignificantEventsPlugin(ctx);
};

export type { AcceptedQuery } from './agent_builder/skills/ki_query_generation';
export type { SignificantEventsRouteRepository } from './routes';
export type { SignificantEventsServerStart } from './types';
export type {
  DiscoveryHandover,
  DiscoveryHandoverState,
} from './lib/maintenance/discovery_handover_types';
export { DiscoveryNotRetiredError } from './lib/maintenance/discovery_handover_errors';
export type { KnowledgeIndicatorReader } from './lib/knowledge_indicators/contract/knowledge_indicator_reader';
export type { TopologySnapshotReader } from './lib/knowledge_indicators/contract/topology_snapshot_reader';
