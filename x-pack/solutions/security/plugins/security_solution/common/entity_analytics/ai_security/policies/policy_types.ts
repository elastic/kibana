/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AiPolicyId, PolicySourceId } from './policy_definitions';

/**
 * The space's advanced setting that adds policy findings to entity risk scores. Off by default. The risk
 * engine runs from a task with no request, so it reads the space's `config` saved object for it.
 */
export const AI_POLICY_RISK_SETTING = 'securitySolution:scoreAiPolicyFindings';

export const AI_POLICIES_DEFINITIONS_URL =
  '/internal/security_solution/ai_security/policies/definitions';
export const AI_POLICIES_PREVIEW_URL = '/internal/security_solution/ai_security/policies/preview';
export const AI_POLICIES_FINDINGS_URL = '/internal/security_solution/ai_security/policies/findings';
export const AI_POLICIES_RECORD_URL = '/internal/security_solution/ai_security/policies/record';

/** The alerts in an entity's latest risk score, each by its concrete index and ID. */
export const AI_RISK_INPUTS_URL = '/internal/security_solution/ai_security/risk_inputs';

export interface RiskInputsResponse {
  readonly inputs: ReadonlyArray<{ readonly index: string; readonly id: string }>;
  /**
   * The policy findings among the inputs, each by its rule and group. An input names the rule event that won
   * when the score was calculated, and its ID changes on each evaluation, so a finding matches by rule and group.
   */
  readonly findings: ReadonlyArray<{
    readonly ruleId: string;
    readonly groupHash: string;
    /** The saved input's own contribution to the score. */
    readonly contribution?: number;
  }>;
  /**
   * How many inputs a score saves. The engine scores from every input and saves only the largest, so a score
   * with this many saved inputs may have counted others. A missing input then does not mean zero contribution.
   */
  readonly limit: number;
}

/** The index of every Universal Alerting rule event. It is shared by every space, so reads filter on the space. */
export const RULE_EVENTS_INDEX = '.rule-events';

/** The exact record a finding names: the concrete index and document ID the rule's query returned. */
export interface SourceRecordRef {
  readonly index: string;
  readonly id: string;
}

/**
 * One action a policy matched. Repeat evaluations and a record re-indexed under a new document ID
 * add nothing: an action is its `actionKey` within the policy.
 */
export interface PolicyFinding {
  readonly policyId: AiPolicyId;
  readonly ruleId: string;
  /**
   * The action's identity: conversation and call for Claude Code, host and process for Elastic Defend, run and
   * call for a ChatGPT Enterprise agent.
   */
  readonly actionKey: string;
  /** The revision of the first evaluation that matched. */
  readonly revision: number;
  readonly latestRevision: number;
  /** Rule events recorded for the action, repeat evaluations included. */
  readonly evaluations: number;
  /** The engine's hash of the rule's group for this action. A rule event names its finding by rule and group. */
  readonly groupHash: string;
  /**
   * The latest evaluation of the rule for this group is a breach. A finding that no longer matches is not in
   * a count or in a risk score, and stays openable.
   */
  readonly stillMatches: boolean;
  readonly source: PolicySourceId;
  readonly sourceRef?: SourceRecordRef;
  /** When the action happened, as the source recorded it. */
  readonly time?: string;
  /** The conversation, or for a hosted agent the run, that the action belongs to. */
  readonly conversationId?: string;
  readonly callId?: string;
  readonly toolName?: string;
  readonly outcome?: string;
  readonly account?: string;
  readonly domain?: string;
  /** The AI tool, for a launch or a policy on tools. */
  readonly tool?: string;
  /** The connector and its action, as `google_drive:write`. */
  readonly connectorAction?: string;
  /** The MCP server a tool call went through, trimmed and lower-cased. */
  readonly mcpServer?: string;
  /** The record is mock data, as the source's own records are tagged. */
  readonly isMock?: boolean;
  readonly hostId?: string;
  readonly hostName?: string;
  readonly osUser?: string;
  readonly processEntityId?: string;
  readonly executable?: string;
  /** The launch's command line, where the policy's query keeps it. */
  readonly commandLine?: string;
}

export interface PolicyFindingsResponse {
  readonly findings: readonly PolicyFinding[];
  /** Rule events read, for the count of what the engine appended against the actions found. */
  readonly ruleEvents: number;
}

export type PolicyEvaluation = 'match' | 'approved' | 'cannot_evaluate';

/** One action in a preview. */
export interface PolicyPreviewAction {
  readonly actionKey: string;
  readonly evaluation: PolicyEvaluation;
  readonly time?: string;
  readonly source: PolicySourceId;
  readonly sourceRef?: SourceRecordRef;
  readonly conversationId?: string;
  readonly callId?: string;
  readonly toolName?: string;
  readonly outcome?: string;
  readonly account?: string;
  readonly domain?: string;
  readonly tool?: string;
  readonly connectorAction?: string;
  readonly mcpServer?: string;
  readonly isMock?: boolean;
  readonly hostName?: string;
  readonly osUser?: string;
}

export interface PolicyPreviewResponse {
  readonly counts: Readonly<Record<PolicyEvaluation, number>>;
  /** At most this many actions of each evaluation, newest first. */
  readonly actions: readonly PolicyPreviewAction[];
  /** The preview read as many rows as its cap allows, so the counts may be short. */
  readonly truncated: boolean;
}
