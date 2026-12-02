/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import { HookLifecycle, HookExecutionMode } from '@kbn/agent-builder-common';
import type {
  AgentConfiguration,
  ConversationAccessControl,
  ConversationRound,
  PreExecutionWorkflowStepData,
} from '@kbn/agent-builder-common';
import type { ProcessedRoundInput } from '../processed_input';
import type { RunToolReturn } from '../runner';
import type { ToolCallSource } from '../runner/runner';
import type { ToolHandlerContext } from '../tools/handler';
import type { ExecutionConversationAccess } from '../agents/provider';
import type { CycleHookDefinition } from './cycle';

export { HookLifecycle, HookExecutionMode };

interface AgentHookContextBase {
  request: KibanaRequest;
  abortSignal?: AbortSignal;
  agentId?: string;
  /**
   * Service account the execution runs as. A hook resolving the agent passes it to the agent
   * registry, since the account holds no access to the agent of its own.
   */
  runAs?: string;
  /** The workflow run whose `ai.agent` step started this execution. */
  workflowExecutionId?: string;
}

export interface BeforeAgentHookContext extends AgentHookContextBase {
  nextInput: ProcessedRoundInput;
  /** 0 for the initial execution, 1+ for a resume (legacy history may not retain exact counts). */
  roundExecutionIndex?: number;
  /** Accumulated output of the pre-execution workflows that already ran for this round. */
  preExecutionWorkflow?: PreExecutionWorkflowStepData;
  /**
   * Id of the conversation this round belongs to. Absent for standalone (sub-agent) runs.
   * For `ai.agent` workflow steps that set neither `create-conversation` nor `conversation_id`,
   * it names a placeholder conversation that is never persisted, so the id is safe to correlate a
   * single round but not to key anything that must outlive it.
   */
  conversationId?: string;
  /**
   * How this run relates to its conversation. With `readOnly`, `conversationId` names a real
   * conversation that will not receive this round.
   */
  conversationAccess: ExecutionConversationAccess;
}

interface ToolCallHookContextBase extends AgentHookContextBase {
  toolId: string;
  toolCallId: string;
  toolParams: Record<string, unknown>;
  source: ToolCallSource;
}

export type BeforeToolCallHookContext = ToolCallHookContextBase;
export interface AfterToolCallHookContext extends ToolCallHookContextBase {
  toolReturn: RunToolReturn;
  toolHandlerContext: ToolHandlerContext;
}

export interface AfterExecutionHookContext extends AgentHookContextBase {
  round: ConversationRound;
  conversationId?: string;
  /**
   * How this run relates to its conversation. With `readOnly`, `conversationId` names a real
   * conversation that will not receive this round.
   */
  conversationAccess: ExecutionConversationAccess;
  /** Who can read the conversation, as it was when the run started. Absent means private. */
  conversationAccessControl?: ConversationAccessControl;
  /** Connector used by this execution, which may differ from a folded pending round's connector. */
  connectorId?: string;
  agentConfiguration: AgentConfiguration;
}

/** No `abortSignal`: blocking hooks refuse to run once it fires, and an aborted run must be marked. */
export interface AfterExecutionFailureHookContext extends Omit<
  AgentHookContextBase,
  'abortSignal'
> {
  error: Error;
  aborted: boolean;
  roundId: string;
  conversationId?: string;
  conversationAccess: ExecutionConversationAccess;
  conversationAccessControl?: ConversationAccessControl;
  connectorId?: string;
  agentConfiguration: AgentConfiguration;
}

export interface HookContextByLifecycle {
  [HookLifecycle.beforeAgent]: BeforeAgentHookContext;
  [HookLifecycle.beforeToolCall]: BeforeToolCallHookContext;
  [HookLifecycle.afterToolCall]: AfterToolCallHookContext;
  [HookLifecycle.afterExecution]: AfterExecutionHookContext;
  [HookLifecycle.afterExecutionFailure]: AfterExecutionFailureHookContext;
}

export type HookContext<E extends HookLifecycle = HookLifecycle> = HookContextByLifecycle[E];

/**
 * Define which return type each hook lifecycle supports.
 */
export interface HookHandlerResultByLifecycle {
  [HookLifecycle.beforeAgent]: {
    nextInput?: ProcessedRoundInput;
    preExecutionWorkflow?: PreExecutionWorkflowStepData;
  };
  [HookLifecycle.beforeToolCall]: {
    toolParams?: Record<string, unknown>;
  };
  [HookLifecycle.afterToolCall]: {
    toolReturn?: RunToolReturn;
  };
  [HookLifecycle.afterExecution]: Record<string, never>;
  [HookLifecycle.afterExecutionFailure]: Record<string, never>;
}

export type HookHandlerResult<E extends HookLifecycle = HookLifecycle> =
  HookHandlerResultByLifecycle[E];

export type BlockingHookHandler<E extends HookLifecycle = HookLifecycle> = (
  context: HookContext<E>
) => Promise<void | HookHandlerResult<E>> | void | HookHandlerResult<E>;

/**
 * Handler for non-blocking hooks. Non-blocking hooks run fire-and-forget; their return value is ignored.
 * They can't return context updates (use blocking hooks for that).
 */
type NonBlockingHookHandler<E extends HookLifecycle = HookLifecycle> = (
  context: HookContext<E>
) => void | Promise<void>;

interface BlockingHookRegistrationEntry<E extends HookLifecycle> {
  mode: HookExecutionMode.blocking;
  handler: BlockingHookHandler<E>;
  /**
   * Optional timeout in milliseconds for this hook. If exceeded, execution fails.
   */
  timeout?: number;
}

interface NonBlockingHookRegistrationEntry<E extends HookLifecycle> {
  mode: HookExecutionMode.nonBlocking;
  handler: NonBlockingHookHandler<E>;
  /**
   * A non-blocking hook runs after the execution has returned, when the execution's own request can
   * no longer authenticate. Set this to receive an independently authenticated `context.request`,
   * valid until the handler settles: the service account the agent is bound to, when the execution
   * has `runAs`. Without `runAs`, or when unset, the hook gets the execution's request. If the
   * request cannot be created the hook does not run.
   */
  requiresServiceAccountRequest?: boolean;
}

type HookRegistrationEntry<E extends HookLifecycle> =
  | BlockingHookRegistrationEntry<E>
  | NonBlockingHookRegistrationEntry<E>;

/**
 * Single hook registration (one lifecycle event). When expanded from a bundle,
 */
export type HookRegistration<E extends HookLifecycle = HookLifecycle> = Pick<
  HookRegistrationsBundle,
  'id' | 'priority'
> &
  HookRegistrationEntry<E>;

/**
 * Bundle of hook registrations for one or more lifecycles in a single call.
 * id and priority apply to all entries in the bundle.
 */
interface HookRegistrationsBundle {
  /**
   * Unique id for this bundle (used as prefix per lifecycle, e.g. `id-beforeToolCall`).
   */
  id: string;
  /**
   * Priority for all hooks in this bundle. Higher values run earlier.
   */
  priority?: number;
  hooks: {
    [K in HookLifecycle]?: HookRegistrationEntry<K>;
  };
}

export interface HooksServiceSetup {
  /**
   * Register one or more lifecycle hooks in a single call.
   */
  register(bundle: HookRegistrationsBundle): void;
  /**
   * Register a hook that runs at the top of agent-loop cycles.
   */
  registerCycleHook(definition: CycleHookDefinition): void;
}

export interface HooksServiceStart {
  /**
   * Runs blocking hooks first (await), then runs non-blocking hooks with the updated context (fire-and-forget).
   * Returns the context as updated by blocking hooks.
   */
  run: <E extends HookLifecycle>(lifecycle: E, context: HookContext<E>) => Promise<HookContext<E>>;
  /**
   * The registered cycle hooks, in registration order.
   */
  listCycleHooks: () => CycleHookDefinition[];
}

export interface AgentBuilderHooks {
  run: HooksServiceStart['run'];
  listCycleHooks: HooksServiceStart['listCycleHooks'];
}
