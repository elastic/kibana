/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  Hypothesis,
  InvestigationImpactResponse,
  InvestigationProposalSummary,
  InvestigationSeverity,
} from '@kbn/agentic-investigations-plugin/common';

/**
 * One decision tree (symptom playbook) the investigation successfully read, and its content
 * (every successful read of it, concatenated in order; a failed read is not accessed at all).
 */
export interface AccessedDecisionTree {
  tree_id: string;
  content: string;
}

/** One tool call the investigation made, with a bounded rendering of its result(s). */
export interface TrajectoryStep {
  tool_id: string;
  params: Record<string, unknown>;
  result: string;
}

/**
 * What the investigation recorded, read from the shared investigations API
 * (`GET /internal/investigations/investigations/{id}`): the agent's summary ("what happened") and
 * verdict (the conclusion) from the conversation metadata, plus its hypotheses, impact, and
 * proposed actions.
 */
export interface InvestigationReport {
  summary?: string;
  conclusion?: string;
  severity?: InvestigationSeverity;
  hypotheses?: Hypothesis[];
  impact?: InvestigationImpactResponse;
  proposals?: Array<Pick<InvestigationProposalSummary, 'title' | 'comment' | 'status'>>;
}

export interface InvestigationJudgeOutput {
  query: string;
  investigation_id?: string;
  structured_report?: InvestigationReport;
  execution_error?: string;
  decision_trees_accessed?: AccessedDecisionTree[];
  tool_call_trajectory?: TrajectoryStep[];
  /** Counted before the trajectory is bounded, so this may exceed its length. */
  tool_call_count?: number;
}

export interface DatasetJudgeExample {
  input: { question: string };
  expected?: Record<string, unknown>;
  metadata: { category?: unknown; case_id: string };
  output: InvestigationJudgeOutput;
}

export const NO_CONCLUSION_ERROR = 'Investigation finished without recording a conclusion';
