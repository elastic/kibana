/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProposalStatus } from '@kbn/proposals-common';
import type { IocKind } from './constants';

export interface ForensicsTimelineEvent {
  timestamp: string;
  host: string;
  description: string;
}

export interface ForensicsIoc {
  value: string;
  comment?: string;
}

export interface ForensicsProposal {
  title: string;
  status: ProposalStatus;
  /** Markdown explaining what is proposed. */
  comment?: string;
  decision?: string;
  decidedBy?: { username: string | null };
  category?: string;
  impact?: string;
  confidence?: string;
  expiresAt?: string;
  actionWorkflowId?: string;
  actionInput?: Record<string, unknown>;
}

export interface ForensicsProposals {
  /** At most `MAX_PROPOSALS`, every open one first. */
  proposals: readonly ForensicsProposal[];
  /** How many the Investigation has, superseded revisions left out; more than are listed when truncated. */
  total: number;
  /** How many await a decision, listed or not. */
  awaitingTotal: number;
  /** How many are running, listed or not. */
  runningTotal: number;
}

export interface ForensicsAlert {
  ruleName: string;
  severity: string;
  riskScore: number;
  /** The alert's `@timestamp`, which places it on the timeline. */
  timestamp?: string;
}

/** Everything the card is built from, as read from the Investigation and the indices. */
export interface ForensicsSummaryInputs {
  /** The indicator's `forensic_verdict`; blank when no analysis ran. */
  verdict?: string;
  autonomy?: string;
  /** When the indicator was retired with its verdict. */
  analyzedAt?: string;
  /** The Investigation's `metadata.summary`. */
  summary?: string;
  attack?: {
    title?: string;
    tactics: readonly string[];
    alertIds: readonly string[];
  };
  timeline?: {
    events: readonly ForensicsTimelineEvent[];
    window?: { start: string; end: string };
  };
  iocs?: Partial<Record<IocKind, readonly ForensicsIoc[]>>;
  proposals: readonly ForensicsProposal[];
  /** How many proposals the Investigation has, when more than `proposals` lists. */
  proposalTotal?: number;
  /** How many proposals await a decision, when more than `proposals` lists. */
  awaitingTotal?: number;
  /** How many proposals are running, when more than `proposals` lists. */
  runningTotal?: number;
  alerts: readonly ForensicsAlert[];
}
