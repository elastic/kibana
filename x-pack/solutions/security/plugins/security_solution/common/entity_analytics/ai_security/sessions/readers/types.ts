/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionKind, SessionSource, SourceRef } from '../session_summary';

/**
 * What a source established about one group. A field is left out when the source did not establish
 * it. Zero, false and an empty list are observations, and only a reader that could have seen the
 * thing writes them.
 */
export interface GroupFacts {
  readonly start: string;
  readonly end?: string;
  /** The account email as the source reported it. */
  readonly requesterEmail?: string;
  /** The source authenticated the caller: `requesterEmail` is who asked, not just an account on a record. */
  readonly requesterAuthenticated?: boolean;
  /** The service account a hosted runtime executed as. */
  readonly runtimeAccount?: string;
  /** Deployment name carried by the runtime record. */
  readonly hostedService?: string;
  /** Who created the agent's definition. */
  readonly creator?: string;
  /** The OS account the tool ran as, where the source recorded one. */
  readonly localAccount?: string;
  /** The record was generated from a published schema, not collected. */
  readonly mock?: boolean;
  /** Tools the session used, as observed. */
  readonly toolNames?: readonly string[];
  /** The organisation or tenant the source reported, which the document ID includes. */
  readonly tenantId?: string;
  /** The source's own agent ID, for an agent that runs in its service. */
  readonly agentId?: string;
  readonly prompts?: number;
  readonly toolCalls?: number;
  /** Command lines the source named, in order. */
  readonly commands?: readonly string[];
  readonly firstPrompt?: string;
  /** True only when the source established that permission prompts were off. */
  readonly permissionPromptsOff?: boolean;
  readonly requests?: number;
  readonly models?: readonly string[];
  readonly inputTokens?: number;
  readonly outputTokens?: number;
}

/** One group of one source, reduced to the facts the summary is built from. */
export interface NormalisedGroup {
  readonly source: SessionSource;
  readonly kind: SessionKind;
  /** The value of `gen_ai.agent.name`: the tool or product that did the work. */
  readonly toolName: string;
  /** The group's ID as the source gives it. It is never prefixed or rewritten. */
  readonly nativeId: string;
  readonly facts: GroupFacts;
  /** The group's root record: where the page reads the evidence. */
  readonly rootRef?: SourceRef;
  /**
   * An exact link to Endpoint's launches: the native ID is the `process.ai_agent.session_id` of a
   * launch of this tool. Only a source whose ID Defend carries says so. Nothing is joined by a name or a time.
   */
  readonly endpointLink?: { readonly agentName: string };
}
