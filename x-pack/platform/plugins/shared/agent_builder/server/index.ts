/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { PluginInitializer, PluginInitializerContext } from '@kbn/core/server';
import type { AgentBuilderConfig } from './config';
import type {
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies,
} from './types';

export type {
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  ToolsSetup,
  ToolsStart,
  ConversationsStart,
  ConversationPublicClient,
} from './types';

export type { ConversationGetOptions, ConversationListOptions } from '@kbn/agent-builder-common';

export const plugin: PluginInitializer<
  AgentBuilderPluginSetup,
  AgentBuilderPluginStart,
  AgentBuilderSetupDependencies,
  AgentBuilderStartDependencies
> = async (pluginInitializerContext: PluginInitializerContext<AgentBuilderConfig>) => {
  const { AgentBuilderPlugin } = await import('./plugin');
  return new AgentBuilderPlugin(pluginInitializerContext);
};

export { config } from './config';

export { ExecutionStatus } from '@kbn/agent-builder-common';
export { apiPrivileges as agentBuilderApiPrivileges } from '../common/features';
export type {
  ConversationExecutionParams,
  ConversationAgentExecution,
} from '@kbn/agent-builder-server/execution';
export {
  loadTracingPrivacySettings,
  withAgentBuilderContext,
  type TracingPrivacySettings,
} from './tracing';
