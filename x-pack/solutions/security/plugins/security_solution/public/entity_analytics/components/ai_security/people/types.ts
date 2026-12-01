/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RiskSeverity } from '../../../../../common/search_strategy';

/** One account's Claude Code usage over the last 30 days, read from its telemetry at page load. */
export interface ClaudeCodeUsage {
  /** Lower case. */
  readonly email: string;
  /** Distinct Claude Code session IDs. A resumed conversation keeps its ID, so it counts once. */
  readonly sessions: number;
  readonly prompts: number;
  readonly lastActive?: string;
}

/** One account seen as the actor in Cursor's audit log over the last 30 days. */
export interface CursorAuditUsage {
  /** Lower case. */
  readonly email: string;
  readonly events: number;
  readonly lastActive?: string;
}

/** A stored user row that carries an email. */
export interface PersonUserRow {
  readonly entityId: string;
  readonly name?: string;
  readonly emails: readonly string[];
  readonly resolvedTo: readonly string[];
  readonly watchlistIds: readonly string[];
  readonly riskLevel?: RiskSeverity;
  readonly riskScore?: number;
}

/** Where the page learned that a person uses a tool. */
export type PersonToolSource = 'telemetry' | 'audit_log' | 'agent';

export interface PersonTool {
  /** `process.ai_agent.name` values: `claude_code` or `cursor`. */
  readonly name: string;
  readonly sources: readonly PersonToolSource[];
}

/** One row of the People tab: a person and their AI usage. */
/** One of a person's agents, with its own score. The person's score doesn't include it. */
export interface PersonAgent {
  readonly entityId: string;
  readonly agentName: string;
  readonly riskLevel?: RiskSeverity;
  readonly riskScore?: number;
}

export interface PersonRow {
  /** The person's primary user entity ID, or `email:<address>` when no user row carries the email. */
  readonly key: string;
  /** The primary stored user row. Absent when telemetry or an agent names an email no row carries. */
  readonly entityId?: string;
  readonly name: string;
  readonly emails: readonly string[];
  readonly tools: readonly PersonTool[];
  /** Claude Code sessions in the last 30 days, from telemetry. Absent with no telemetry for them. */
  readonly telemetrySessions?: number;
  readonly telemetryPrompts?: number;
  /** The newest of their telemetry, audit log and agents' last seen. */
  readonly lastActive?: string;
  /** Stored `ai_agent` rows that act for this person. */
  readonly agentCount: number;
  readonly agents: readonly PersonAgent[];
  /** Sessions those agents ran in the last 30 days, as Elastic Defend saw them. */
  readonly agentSessions?: number;
  readonly watchlistIds: readonly string[];
  readonly riskLevel?: RiskSeverity;
  readonly riskScore?: number;
}

/** One Claude Code session of a person, from telemetry. */
export interface PersonSession {
  readonly sessionId: string;
  readonly startedAt?: string;
  readonly lastEventAt?: string;
  readonly prompts: number;
  readonly toolCalls: number;
  /** Up to 10 distinct tool names. */
  readonly tools: readonly string[];
  /** One prompt of the session, if the collector logs prompts. `VALUES` keeps no order. */
  readonly samplePrompt?: string;
}
