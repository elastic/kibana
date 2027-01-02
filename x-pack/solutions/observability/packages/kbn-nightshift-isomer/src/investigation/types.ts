/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvidenceChart } from '@kbn/agentic-investigations-impact';
import type { ProposalConfidence, ProposalImpact } from '@kbn/proposals-common';
import type { Severity } from '@kbn/significant-events-schema';

/** What a lifecycle message says about an investigation. */
export interface NotifiableInvestigation {
  investigation_id: string;
  title: string;
  severity?: Severity;
  status?: 'open' | 'closed';
  /** The subject that started the investigation. */
  trigger?: {
    type: 'alert' | 'significant_event' | 'manual' | 'slack_thread';
    title?: string;
    automated?: boolean;
  };
  /** ISO 8601, with an offset, as is `updated_at`. */
  created_at?: string;
  updated_at?: string;
  in_progress?: boolean;
  summary?: string;
  /** The conclusion: what caused it. */
  verdict?: string;
  impact?: {
    summary?: string;
    /** Markdown: what the impact chart shows, or the observation when there is no chart. */
    description?: string;
    /** Each entity's Markdown description and chart show how it was affected. */
    entities?: ReadonlyArray<{ name: string; description?: string; chart?: EvidenceChart }>;
    chart?: EvidenceChart;
  };
  /** Every hypothesis, dismissed ones included. */
  hypotheses?: ReadonlyArray<{
    candidate: string;
    confidence: number;
    status: string;
    reason?: string;
  }>;
  /** Pending proposed actions; the Slack message only counts them. */
  recommendations?: ReadonlyArray<{
    title: string;
    impact?: ProposalImpact;
    confidence?: ProposalConfidence;
  }>;
  error?: string;
}
