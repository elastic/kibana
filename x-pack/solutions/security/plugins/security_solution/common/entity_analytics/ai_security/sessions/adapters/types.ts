/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessRecord } from '../../activity/types';

/** A vendor telemetry event, reduced to what the session maintainer reads. */
export interface TelemetryEvent {
  readonly timestamp: string;
  readonly sessionId: string;
  readonly eventName?: string;
  readonly toolName?: string;
  readonly commandLine?: string;
  readonly toMode?: string;
  readonly email?: string;
  /** The prompt as the vendor sent it. Absent unless the customer turned prompt logging on. */
  readonly promptText?: string;
  readonly model?: string;
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

export interface TelemetrySummary {
  readonly prompts: number;
  readonly toolCalls: number;
  /** Commands the agent ran through its shell tool. */
  readonly commands: readonly string[];
  readonly permissionPromptsOff: boolean;
  /** The first prompt in full. Absent when no prompt event carried text. */
  readonly firstPrompt?: string;
  /** Model requests the telemetry reported. */
  readonly requests: number;
  readonly models: readonly string[];
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/**
 * What the session maintainer needs to know about one vendor, and nothing else. The maintainer and
 * the page stay vendor neutral, so supporting a new tool is a new adapter. Anything an ingest
 * pipeline can map to a field belongs there, not here.
 */
export interface VendorAdapter {
  /** The value of `process.ai_agent.name`. */
  readonly name: string;
  /** Whether Defend carries the vendor's session ID. Without it a session is one Defend launch. */
  readonly hasDefendSessionId: boolean;
  /** The agent's launch was headless, as in `claude -p`. */
  isHeadless: (root: ProcessRecord) => boolean;
  /** The agent's launch skipped its permission prompts. */
  hasPermissionPromptsOff: (root: ProcessRecord) => boolean;
  /** A command the agent runs for itself at start-up or around a tool call, not one the user's work ran. */
  isStartupNoise: (process: ProcessRecord) => boolean;
  /** A shell or runtime between the agent and what it ran, which isn't a command of its own. */
  isWrapper: (process: ProcessRecord) => boolean;
  /** What the vendor's telemetry says the session did. */
  summariseTelemetry: (events: readonly TelemetryEvent[]) => TelemetrySummary;
}
