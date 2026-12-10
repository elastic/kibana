/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** One agent install: the three fields its Entity Store ID is made of. */
export interface AgentIdentity {
  readonly entityId: string;
  readonly agentName: string;
  readonly hostId: string;
  readonly userName: string;
}

/** One process, merged from its fork and exec events. */
import type { SessionKind } from '../sessions/session_summary';

export interface ProcessRecord {
  readonly entityId: string;
  readonly timestamp: string;
  readonly documentId?: string;
  readonly index?: string;
  readonly pid?: number;
  /** Elastic Agent ID of the Defend install that saw the process (`agent.id`). */
  readonly endpointAgentId?: string;
  readonly parentEntityId?: string;
  readonly ancestry: readonly string[];
  readonly name?: string;
  readonly executable?: string;
  readonly commandLine?: string;
  /** Arguments in order, from `_source`. ES|QL returns keyword arrays sorted, so they come separately. */
  readonly args?: readonly string[];
  /** Arguments as ES|QL returns them, sorted. Only for matching, never for display. */
  readonly unorderedArgs: readonly string[];
  readonly workingDirectory?: string;
  readonly userName?: string;
  readonly sessionId?: string;
  readonly email?: string;
  readonly isDescendant: boolean;
  readonly entryLeaderEntityId?: string;
  readonly entryLeaderStart?: string;
  readonly entryLeaderName?: string;
  readonly entryMetaType?: string;
  readonly interactive?: boolean;
  /** The event came from an exec, so its command line is the process's own. */
  readonly hasExec: boolean;
}

export type LaunchMode = 'interactive' | 'scripted' | 'scheduled' | 'unknown';

/**
 * Whether the run's root process has ended, from Defend's end events at read time. `stale` is a
 * root with no end event that started before the cap: a long session or a host that went offline.
 */
export type RunStatus =
  | { readonly kind: 'running' }
  | { readonly kind: 'stale'; readonly since: string }
  | { readonly kind: 'ended' };

/** An alert on the agent, with the process fields that tie it to a run. */
export interface RunAlertRecord {
  readonly id: string;
  /** The alerts index the alert is in, to open it in the alert flyout. */
  readonly index?: string;
  readonly timestamp: string;
  /** When the source event happened (`kibana.alert.original_time`). */
  readonly eventTime?: string;
  readonly processEntityId?: string;
  readonly parentEntityId?: string;
  readonly ancestry: readonly string[];
  readonly entryLeaderEntityId?: string;
  /** `kibana.alert.workflow_status`: open, acknowledged or closed. */
  readonly workflowStatus?: string;
  /** `kibana.alert.severity`: low, medium, high or critical. */
  readonly severity?: string;
  /** `kibana.alert.risk_score`, 0 to 100. */
  readonly riskScore?: number;
  readonly ruleName?: string;
  /** The detection the alert's own event names (`rule.name`), as Elastic Defend's behaviour rules do. */
  readonly eventRuleName?: string;
  /** `kibana.alert.rule.uuid`: the rule's saved object ID, to read its definition. */
  readonly ruleUuid?: string;
  /** The event a telemetry alert was raised from: `user_prompt`, `tool_result`, `permission_mode_changed`. */
  readonly eventName?: string;
  /** `claude_code.events.prompt.id` of that event, which places a prompt alert on its prompt. */
  readonly promptId?: string;
  /** `gen_ai.tool.call.id` of that event, which places a tool call alert on its call. */
  readonly toolCallId?: string;
  /** The source documents of the alert (`kibana.alert.ancestors.id`). */
  readonly sourceIds?: readonly string[];
}

export interface TimeWindow {
  readonly from: string;
  readonly to: string;
}

/**
 * One launch as the first read sees it: the agent's own processes (the root and its re-execs),
 * without the commands they ran. The same unit as the flyout's `AgentRun`, which the session's
 * detail read builds.
 */
export interface AgentSession {
  readonly id: string;
  readonly root: ProcessRecord;
  readonly start: string;
  /** The last end event of the agent's own processes, when the root has ended. */
  readonly end?: string;
  readonly launchMode: LaunchMode;
  readonly isHeadless: boolean;
  readonly permissionPromptsOff: boolean;
  /** Absent when end events couldn't be read. */
  readonly status?: RunStatus;
  /**
   * Alerts tied to the session by the agent's own processes, or by terminal session and time for
   * alerts on deeper descendants, newest first. The detail read adds any it ties by ancestry.
   */
  readonly alertIds: readonly string[];
  /** Set where the session comes from a session summary, which also names the machine it ran on. */
  readonly summary?: SessionSummaryFacts;
}

/** What a session summary says about the session, for a row in the agent's activity. */
export interface SessionSummaryFacts {
  /** The vendor's session ID, which telemetry and alerts hold. Absent for a Defend launch with none. */
  readonly vendorSessionId?: string;
  /** The launch's root process, where Defend saw the session. */
  readonly processEntityId?: string;
  readonly sources: readonly string[];
  readonly agentName: string;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly userName?: string;
  /** Prompts, tool calls and commands are left out where no source could see them. */
  readonly prompts?: number;
  readonly toolCalls?: number;
  readonly commands?: number;
  readonly commandNames?: readonly string[];
  readonly kind: SessionKind;
  /** The account email as a source reported it. */
  readonly requesterEmail?: string;
  /** The first prompt, cut at 2,000 characters. Absent when the vendor sent no prompt text. */
  readonly firstPrompt?: string;
  readonly models?: readonly string[];
  readonly requests?: number;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
  /** Absent when no Defend launch saw the session. */
  readonly filesOutside?: number;
  readonly networkDestinations?: number;
}

/** The agent's sessions in a fixed window, newest first, plus what the detail read reuses. */
export interface AgentSessions {
  readonly sessions: readonly AgentSession[];
  readonly window: TimeWindow;
  /** Start events of the agent's own processes in the window. */
  readonly ownEvents: readonly ProcessRecord[];
  /** Agent processes with an end event. Absent when end events couldn't be read. */
  readonly endedProcessIds?: ReadonlySet<string>;
  readonly alerts: readonly RunAlertRecord[];
  /** Read time, in milliseconds. */
  readonly now: number;
  /** The read hit its limit, so the oldest sessions in the window may be missing. */
  readonly truncated: boolean;
}
