/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AgentSession,
  AgentSessions,
  LaunchMode,
  ProcessRecord,
  RunAlertRecord,
  RunStatus,
  TimeWindow,
} from '../../../../../common/entity_analytics/ai_security/activity/types';
import type {
  RunReach,
  SideEffects,
} from '../../../../../common/entity_analytics/ai_security/activity/run_reach';

export type {
  AgentSession,
  AgentSessions,
  LaunchMode,
  ProcessRecord,
  RunAlertRecord,
  RunStatus,
  TimeWindow,
  RunReach,
  SideEffects,
};

/** What the tool reported for a call, from the vendor's own fields. Absent where the source sent none. */
export interface ToolReport {
  /** `true` and `false` are `claude_code.events.success`. Absent when the vendor sent neither. */
  readonly success?: boolean;
  readonly error?: string;
  /** `event.outcome`: success or failure, as the pipeline set it. */
  readonly outcome?: string;
  readonly durationMs?: number;
  /** The call's arguments as the vendor sent them: `tool_input`, then `tool_parameters`. */
  readonly toolInput?: string;
  readonly toolParameters?: string;
}

export interface OtelRecord extends ToolReport {
  /** The telemetry document's `_id`, so a step can be cited exactly. */
  readonly documentId?: string;
  /** The concrete index of the telemetry document, with `documentId` the exact source record. */
  readonly index?: string;
  readonly timestamp: string;
  readonly conversationId?: string;
  readonly eventName?: string;
  readonly prompt?: string;
  readonly promptId?: string;
  readonly toolName?: string;
  /** The vendor's tool call ID (`gen_ai.tool.call.id`), which the tool call's events share. */
  readonly toolCallId?: string;
  readonly commandLine?: string;
  readonly mcpServer?: string;
  readonly decision?: string;
  /** What a permission mode change says it changed to and from, where the record says. */
  readonly toMode?: string;
  readonly fromMode?: string;
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  readonly isMock: boolean;
}

export interface ProcessStep {
  readonly kind: 'process';
  readonly timestamp: string;
  readonly process: ProcessRecord;
  readonly sideEffects?: SideEffects;
  /** The agent's own process (a launch re-exec), not a command it ran. */
  readonly isAgentProcess: boolean;
  /** Known start-up and tool preamble noise, hidden by default and counted. */
  readonly isSetup: boolean;
  /** The step ran as a different OS user than the install, for example under `sudo`. */
  readonly ranAsOtherUser?: string;
}

export interface PromptStep {
  readonly kind: 'prompt';
  readonly timestamp: string;
  /** The telemetry document's `_id` and index, the exact source record. */
  readonly documentId?: string;
  readonly index?: string;
  readonly conversationId?: string;
  /** `claude_code.events.prompt.id`, which an alert on the prompt carries. */
  readonly promptId?: string;
  /** Absent when OTel saw the prompt but didn't log its text. */
  readonly text?: string;
  readonly isMock: boolean;
}

export interface ToolCallStep extends ToolReport {
  readonly kind: 'tool_call';
  readonly timestamp: string;
  /** The telemetry document's `_id`. */
  readonly documentId?: string;
  readonly index?: string;
  /** The conversation the call belongs to. */
  readonly conversationId?: string;
  readonly toolName?: string;
  /** The vendor's tool call ID, as the vendor gave it. */
  readonly toolCallId?: string;
  readonly commandLine?: string;
  readonly mcpServer?: string;
  readonly decision?: string;
  readonly isMock: boolean;
}

export interface OtelEventStep {
  readonly kind: 'otel_event';
  readonly timestamp: string;
  readonly documentId?: string;
  readonly index?: string;
  readonly conversationId?: string;
  readonly eventName?: string;
  readonly mcpServer?: string;
  readonly toMode?: string;
  readonly fromMode?: string;
  readonly isMock: boolean;
}

export type ActivityStep = ProcessStep | PromptStep | ToolCallStep | OtelEventStep;

export interface ModelUsage {
  readonly requests: number;
  readonly models: readonly string[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Steps in one agent session, or before any session ID was seen (`sessionId` absent). */
export interface ActivitySection {
  readonly sessionId?: string;
  readonly steps: readonly ActivityStep[];
  readonly modelUsage?: ModelUsage;
}

/** One launch of the agent and everything its process tree did. */
export interface AgentRun {
  readonly id: string;
  readonly root: ProcessRecord;
  readonly rootSideEffects?: SideEffects;
  readonly start: string;
  readonly end: string;
  readonly launchMode: LaunchMode;
  readonly isHeadless: boolean;
  readonly headlessPrompt?: string;
  readonly sessionIds: readonly string[];
  readonly sections: readonly ActivitySection[];
  /** Absent when end events couldn't be read. */
  readonly status?: RunStatus;
  readonly reach: RunReach;
  /** Alerts on a process of this run, newest first. */
  readonly alertIds: readonly string[];
}

/** Sessions on one calendar day, for the histogram. Days with none are kept as zero. */
export interface SessionDay {
  /** Start of the day, in milliseconds. */
  readonly day: number;
  readonly sessions: number;
  readonly sessionsWithAlerts: number;
}

/** What one session did, from its detail read. */
export interface AgentSessionDetail {
  /** Absent when the session's root wasn't found again, which a newer read can cause. */
  readonly run?: AgentRun;
  /** Descendants in the session's window that couldn't be tied to a launch. */
  readonly unplacedSteps: readonly ActivityStep[];
  readonly otelMatch: OtelMatch;
  /** OTel couldn't be read (as opposed to: there is none). */
  readonly otelFailed: boolean;
  readonly truncated: boolean;
}

export type OtelMatch = 'session' | 'account' | 'none';

/** Which data layers exist for this agent. */
export interface ActivityLayers {
  readonly defendRuns: boolean;
  readonly sessionIds: boolean;
  readonly headlessPrompts: boolean;
  readonly otelEvents: boolean;
  readonly otelToolCalls: boolean;
  readonly otelPrompts: boolean;
}

export interface AgentActivity {
  readonly runs: readonly AgentRun[];
  /** Descendants run by this install that couldn't be tied to one launch. Never dropped. */
  readonly unplacedSteps: readonly ActivityStep[];
  readonly layers: ActivityLayers;
  readonly otelMatch: OtelMatch;
  readonly truncated: boolean;
}
