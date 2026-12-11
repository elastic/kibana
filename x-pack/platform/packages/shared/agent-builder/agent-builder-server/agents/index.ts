/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

export type {
  AgentHandlerParams,
  AgentHandlerContext,
  AgentHandlerReturn,
  AgentHandlerFn,
  AgentEventEmitter,
  AgentEventEmitterFn,
  ExperimentalFeatures,
  DeploymentContext,
  DeploymentEnvironment,
  DeductiveRuntimeConfig,
  SubAgentExecutor,
  SubAgentExecution,
  ConversationClient,
  ExecutionConversationAccess,
} from './provider';
export type {
  RunAgentFn,
  RunAgentParams,
  RunAgentReturn,
  ScopedRunAgentFn,
  ScopedRunnerRunAgentParams,
  RunAgentOnEventFn,
} from './runner';
export type {
  BuiltInAgentDefinition,
  BuiltInAgentConfiguration,
  AgentConfigContext,
  AgentAvailabilityContext,
  AgentAvailabilityHandler,
  AgentAvailabilityResult,
  AgentAvailabilityConfig,
} from './builtin_definition';
export type {
  AgentTypeDefinition,
  AgentTypeRegistry,
  ExternalWorkspaceFsContext,
} from './type_definition';
export type { AiIndexDetail, AiIndexResolver } from './ai_index_resolver';
export {
  mergeAgentConfiguration,
  ADMIN_INSTRUCTIONS_HEADER,
  type AgentBaseConfiguration,
} from './merge_configuration';
export type {
  InternalAgentDefinition,
  InternalAgentDefinitionAvailabilityHandler,
  AgentRegistry,
} from './registry';
