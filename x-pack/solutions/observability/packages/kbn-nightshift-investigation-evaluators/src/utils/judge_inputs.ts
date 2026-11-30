/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AccessedDecisionTree,
  DatasetJudgeExample,
  InvestigationReport,
  InvestigationJudgeOutput,
  TrajectoryStep,
} from './investigation_types';
import { NO_CONCLUSION_ERROR } from './investigation_types';

const REFERENCE_KEYS = ['reference_answer', 'answer', 'ground_truth', 'response'] as const;

/**
 * The reference (ground-truth) answer for an example. Real customer0 datasets store it under
 * `output.reference_answer`; the remaining keys mirror the fallbacks deductive's harness reads
 * (`_safe_get(example.outputs, "answer", "reference_answer", "ground_truth")`).
 */
export const extractReferenceAnswer = (
  expected: DatasetJudgeExample['expected']
): string | undefined => {
  if (!expected) return undefined;
  for (const key of REFERENCE_KEYS) {
    const value = expected[key];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return undefined;
};

/**
 * Compose the candidate "final answer" text the judges score, from what the investigation
 * recorded. Deductive judges read a single `final_answer` string; the investigation agent instead
 * records a verdict (the root-cause narrative, `conclusion` here), so we lead with it and append
 * the summary of what happened and the confirmed/likely hypotheses.
 */
export const composeAnswerText = (report: InvestigationReport | undefined): string => {
  if (!report) return '';
  const parts: string[] = [];
  if (report.conclusion) parts.push(`Conclusion: ${report.conclusion}`);
  if (report.summary) parts.push(`Summary: ${report.summary}`);
  if (report.severity) parts.push(`Severity: ${report.severity}`);
  const hypotheses = report.hypotheses ?? [];
  if (hypotheses.length > 0) {
    const rendered = hypotheses
      .slice()
      .sort((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))
      .map((hypothesis) => {
        const confidence = Math.round((hypothesis.confidence ?? 0) * 100);
        const reason = hypothesis.reason ? ` — ${hypothesis.reason}` : '';
        return `- [${hypothesis.status}, ${confidence}% confidence] ${hypothesis.candidate}${reason}`;
      })
      .join('\n');
    parts.push(`Hypotheses:\n${rendered}`);
  }
  return parts.join('\n\n');
};

/**
 * Compose the report's own evidence text, per-hypothesis evidence tagged with that hypothesis's
 * candidate and status so a judge cannot attribute a rejected/secondary hypothesis's evidence to
 * the primary conclusion, plus the impact evidence and the actions the agent proposed. This is the
 * model's own *selected* evidence, not what it actually accessed — see `composeTrajectoryText`.
 * Evidence descriptions carry the ES|QL the agent ran; chart points are left out.
 */
export const composeEvidenceText = (report: InvestigationReport | undefined): string => {
  if (!report) return '';
  const lines: string[] = [];
  for (const hypothesis of report.hypotheses ?? []) {
    for (const evidence of hypothesis.evidence ?? []) {
      const chart = evidence.chart ? ` [chart: ${evidence.chart.title}]` : '';
      lines.push(
        `- [${hypothesis.status}] ${hypothesis.candidate}: ${evidence.description ?? ''}${chart}`
      );
    }
  }
  if (report.impact?.summary) {
    lines.push(`- impact: ${report.impact.summary}`);
  }
  for (const proposal of report.proposals ?? []) {
    lines.push(`- proposed action: ${proposal.title}`);
  }
  return lines.join('\n');
};

/**
 * Render the investigation's actual tool-call trajectory: what it called, with what arguments,
 * and what came back, in order. Unlike `composeEvidenceText` (the model's own selected evidence),
 * this is the real accessed history, so judges that must verify what the agent actually saw —
 * rca_anti_leakage, truthfulness, decision_tree_helpfulness — use this instead.
 */
export const composeTrajectoryText = (trajectory: TrajectoryStep[] | undefined): string => {
  if (!trajectory || trajectory.length === 0) return '';
  return trajectory
    .map(
      ({ tool_id: toolId, params, result }, index) =>
        `${index + 1}. ${toolId}(${JSON.stringify(params)})\n   → ${result}`
    )
    .join('\n');
};

/**
 * Render the decision tree(s) (symptom playbooks) the agent opened for the judge. A tree opened
 * without readable content (e.g. a read that errored) still surfaces the tree id.
 */
export const composeDecisionTreesText = (trees: AccessedDecisionTree[] | undefined): string => {
  if (!trees || trees.length === 0) return '';
  return trees
    .map(({ tree_id: treeId, content }) =>
      content
        ? `### ${treeId}\n${content}`
        : `### ${treeId}\n(opened, no readable content captured)`
    )
    .join('\n\n');
};

/** Everything a judge needs about one investigation run, derived once and shared. */
export interface JudgeInputs {
  question: string;
  reference?: string;
  answer: string;
  /** The report's own selected evidence, tagged by hypothesis. */
  evidence: string;
  /** The actual tool-call trajectory: what the agent really accessed, in order. */
  trajectory: string;
  category?: string;
  executionError?: string;
  decisionTrees: string;
  hasDecisionTrees: boolean;
}

export const buildJudgeInputs = (
  input: DatasetJudgeExample['input'],
  output: InvestigationJudgeOutput,
  expected: DatasetJudgeExample['expected'],
  metadata: DatasetJudgeExample['metadata']
): JudgeInputs => ({
  question: output.query || (typeof input?.question === 'string' ? input.question : ''),
  reference: extractReferenceAnswer(expected),
  answer: composeAnswerText(output.structured_report),
  evidence: composeEvidenceText(output.structured_report),
  trajectory: composeTrajectoryText(output.tool_call_trajectory),
  category: typeof metadata?.category === 'string' ? metadata.category : undefined,
  executionError: output.execution_error,
  decisionTrees: composeDecisionTreesText(output.decision_trees_accessed),
  hasDecisionTrees: Boolean(output.decision_trees_accessed?.length),
});

/**
 * An execution error that leaves nothing to grade. A run that only failed to record its verdict
 * still recorded hypotheses, so it is graded on those and labelled `no_verdict`.
 */
export const fatalExecutionError = ({ executionError }: JudgeInputs): string | undefined =>
  executionError === NO_CONCLUSION_ERROR ? undefined : executionError;

export const NO_VERDICT_PREFIX = 'No verdict was recorded; graded the recorded hypotheses. ';

export const NO_TRAJECTORY_EXPLANATION =
  'No tool-call trajectory was captured for this run, so what the agent accessed cannot be judged.';
