/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';

export const MAX_PROPOSAL_TITLE_LENGTH = 256;
export const MAX_PROPOSAL_COMMENT_LENGTH = 8192;

/** Space and user request a proposals operation runs under. */
export interface ProposalsProviderContext {
  spaceId: string;
  request: KibanaRequest;
}

/** A change for a person to approve, which runs `actionWorkflowId` as the approver. */
export interface ActionProposal {
  /** Deterministic, so a re-run proposing the same change does not create a second proposal. */
  id: string;
  /** What the proposal is listed under; proposals carry no other subject. */
  conversationId: string;
  title: string;
  /** Markdown. */
  comment: string;
  actionWorkflowId: string;
  actionInput: Record<string, unknown>;
  confidence?: string;
}

/** A proposal nobody decided yet. */
export interface PendingProposal {
  id: string;
  actionInput: Record<string, unknown>;
}

/** `deciding`: approved, with its action still running. `closed`: dismissed, expired or replaced. */
export type ProposalOutcome = 'pending' | 'deciding' | 'succeeded' | 'failed' | 'closed';

/** A proposal and where it stands. */
export interface ProposalState extends PendingProposal {
  outcome: ProposalOutcome;
  /** Why its action failed. */
  error?: string;
}

export type ProposalsErrorReason = 'forbidden' | 'not_found' | 'conflict' | 'invalid';

/** A proposals operation that was refused. */
export class ProposalsError extends Error {
  constructor(
    public readonly reason: ProposalsErrorReason,
    message: string
  ) {
    super(message);
    this.name = 'ProposalsError';
  }
}

/** Proposal operations Context Engine uses to put changes up for review. */
export interface ProposalsProvider {
  /** Resolves `false` when a proposal already exists under the id. */
  create(args: ProposalsProviderContext & { proposal: ActionProposal }): Promise<boolean>;
  /** The undecided proposals listed under `conversationId`, without the ones a revision replaced. */
  listPending(
    args: ProposalsProviderContext & { conversationId: string }
  ): Promise<ProposalState[]>;
  /** The proposal, when it is listed under `conversationId`. */
  get(
    args: ProposalsProviderContext & { id: string; conversationId: string }
  ): Promise<ProposalState | undefined>;
  /** Replaces an undecided proposal with one that has `actionInput` merged into its action input, and resolves the new id. */
  revise(
    args: ProposalsProviderContext & { id: string; actionInput: Record<string, unknown> }
  ): Promise<string>;
  /** Starts the action of an undecided proposal as the user behind the request. */
  approve(args: ProposalsProviderContext & { id: string }): Promise<void>;
  /** Closes an undecided proposal without running its action. */
  dismiss(args: ProposalsProviderContext & { id: string; rationale: string }): Promise<void>;
}

/**
 * Proposals are listed per conversation, and they carry no other subject, so one anchor per AI
 * index lets a panel list the proposals about it.
 */
export const proposalAnchorFor = (aiIndexId: string): string => `context-engine:${aiIndexId}`;
