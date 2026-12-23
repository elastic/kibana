/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core-http-server';
import type { IScopedClusterClient } from '@kbn/core-elasticsearch-server';
import type { SavedObjectsClientContract } from '@kbn/core-saved-objects-api-server';
import type { Logger } from '@kbn/logging';
import type { MaybePromise } from '@kbn/utility-types';
import type {
  AgentConfiguration,
  AssistantResponse,
  CompactionSummary,
  ConversationOrigin,
  ConversationRoundStep,
  InjectedContextStepData,
  SerializedExecutionError,
  ToolCallStep,
} from '@kbn/agent-builder-common';
import type { ExecutionConversationAccess } from '../agents/provider';
import type { ProcessedRoundInput } from '../processed_input';
import type { ProcessedTimelineEvent } from '../processed_timeline';
import type { ModelProvider } from '../runner';
import type { InternalSkillDefinition } from '../skills';

export const DEFAULT_CYCLE_HOOK_TIMEOUT_MS = 10_000;
export const MAX_CYCLE_HOOK_TIMEOUT_MS = 60_000;

/**
 * When a cycle hook is called: once per round before its first model call, once per execution
 * before its first model call (a resume included), before every research model call, or before
 * every n-th cycle (5, 10, 15, ... for `{ everyCycles: 5 }`).
 */
export type CycleTrigger = 'first' | 'every_execution' | 'every_cycle' | { everyCycles: number };

/**
 * A hook that runs at the top of agent-loop cycles and can add a note the model reads.
 */
export interface CycleHookDefinition {
  /** Unique across cycle hooks. Stamped on every step the hook appends. */
  id: string;
  /** When the handler is called. Defaults to every research cycle. */
  when?: CycleTrigger;
  /** Only run for these agents. Defaults to every agent. */
  boundAgents?: readonly string[];
  /** Wall time per call, in ms. Defaults to DEFAULT_CYCLE_HOOK_TIMEOUT_MS; at most MAX_CYCLE_HOOK_TIMEOUT_MS. */
  timeout?: number;
  /** Called once per execution. Returns the handler for that execution, or `undefined` to sit it out. */
  getHandler: (execution: CycleHookExecutionContext) => MaybePromise<CycleHandler | undefined>;
}

export type CycleHandler = (cycle: CycleContext, api: CycleHookApi) => MaybePromise<void>;

/**
 * What `getHandler` receives: everything known before the first model call of the execution.
 */
export interface CycleHookExecutionContext {
  readonly request: KibanaRequest;
  readonly abortSignal: AbortSignal;
  readonly spaceId: string;

  readonly agent: {
    readonly id: string;
    readonly configuration: AgentConfiguration;
    readonly skills: readonly InternalSkillDefinition[];
  };

  readonly execution: {
    readonly id: string;
    readonly roundId: string;
    readonly resumed: boolean;
    /** Set when this run is a sub-agent spawned by another run. */
    readonly parentId?: string;
  };

  readonly input: ProcessedRoundInput;

  readonly conversation: {
    /** Absent for one-shot runs. */
    readonly id?: string;
    /** The external conversation it continues, such as a Slack thread; absent for Kibana chats. */
    readonly origin?: ConversationOrigin;
    /** `readOnly` when the run must not change the conversation or anything stored for it. */
    readonly access: ExecutionConversationAccess;
    /** The context timeline before this execution. */
    readonly events: readonly ProcessedTimelineEvent[];
    /** The executions on `events`, oldest first; derived from it. */
    readonly executions: readonly ExecutionSummary[];
  };

  /** Platform services scoped to the user. Hook owners build their own from `request`. */
  readonly services: {
    readonly logger: Logger;
    readonly modelProvider: ModelProvider;
    readonly esClient: IScopedClusterClient;
    readonly savedObjectsClient: SavedObjectsClientContract;
  };
}

/** One execution on the conversation's timeline, as its events tell it. */
export interface ExecutionSummary {
  /** The `execution_id` its events carry. */
  readonly id: string;
  /** The processed user message that triggered it; absent when something else did. */
  readonly input?: ProcessedRoundInput;
  /** Its steps, in sequence order. */
  readonly steps: readonly ConversationRoundStep[];
  /** How it ended. */
  readonly outcome: 'responded' | 'prompt_requested' | 'failed' | 'aborted';
  /** The answer, when it responded. */
  readonly response?: AssistantResponse;
  /** The error, when it failed. */
  readonly error?: SerializedExecutionError;
  /** Its events in timeline order: the trigger, then its lifecycle events. */
  readonly events: readonly ProcessedTimelineEvent[];
}

/**
 * What the handler receives on each call: read-only facts about the cycle about to run.
 */
export interface CycleContext {
  /** The cycle about to run, from 0. On a resume, the restored cycle. */
  readonly index: number;
  /** Aborted when this call times out or the execution is aborted: stop, and append nothing. */
  readonly abortSignal: AbortSignal;
  readonly timing: {
    /** Since this execution started. */
    readonly sinceStartMs: number;
    /** Since this hook last appended a note in this execution; absent if it never has. */
    readonly sinceLastAppendMs?: number;
  };
  /** This execution's steps so far, notes included. */
  readonly steps: readonly ConversationRoundStep[];
  /** The previous cycle's tool calls with params and results; empty at cycle 0. */
  readonly previousToolCalls: readonly ToolCallStep[];
  /** The compaction summary in force for this call. */
  readonly summary?: CompactionSummary;
}

export type InjectedContextInput = Omit<InjectedContextStepData, 'hook_id'>;

/**
 * The one thing a handler can do.
 */
export interface CycleHookApi {
  /**
   * Puts text in front of the model as an `injected_context` step stamped with the hook's id.
   * Returns once accepted, without waiting for the model. Throws on invalid input, and once the
   * run has paused or finished.
   */
  append(input: InjectedContextInput): void;
}
