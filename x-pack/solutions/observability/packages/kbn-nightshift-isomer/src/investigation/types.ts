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
  summary?: string;
  /** The conclusion: what caused it. */
  verdict?: string;
  impact?: {
    summary?: string;
    /** Each entity's chart shows how it was affected. */
    entities?: ReadonlyArray<{ name: string; chart?: EvidenceChart }>;
    chart?: EvidenceChart;
  };
  hypotheses?: ReadonlyArray<{
    candidate: string;
    confidence: number;
    status: string;
    reason?: string;
  }>;
  /** Pending proposed actions; the message lists them in its details. */
  recommendations?: ReadonlyArray<{
    title: string;
    impact?: ProposalImpact;
    confidence?: ProposalConfidence;
  }>;
  error?: string;
}
