/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DefaultEvaluators, Evaluator } from '@kbn/evals';
import {
  createQuantitativeCorrectnessEvaluators,
  createQuantitativeGroundednessEvaluator,
} from '@kbn/evals';
import type { ToolingLog } from '@kbn/tooling-log';
import type { HuntArtifacts, HuntReportArtifacts } from '../collect';
import type {
  HuntExpected,
  HuntMatchOutcome,
  HuntReportExpectation,
  HuntWatchExample,
} from '../types';
import { errorMessage } from '../kibana_api';

/**
 * The built-in correctness and groundedness judges score a chat turn: a user question, the
 * agent's final message, the tool calls it made, and a ground-truth answer. A hunt run has none
 * of those literally, so this module maps the run onto that shape once per row and stores the
 * judges' analyses on the artifacts; the quantitative evaluators below then read them back.
 *
 * Sequence Accuracy is left out on purpose: the narrative is a verdict, not a procedure, so that
 * metric is `NOT_APPLICABLE` on every row and would only add a saturated 1.0.
 */

export interface JudgeAnalyses {
  correctnessAnalysis?: Record<string, unknown>;
  groundednessAnalysis?: Record<string, unknown>;
}

export interface JudgeProvenance {
  judgeConnectorId: string;
  judgeConnectorName?: string;
}

const TIER1_WORDING: Record<NonNullable<HuntReportExpectation['tier1Status']>, string> = {
  scope_blocked: 'never ran because no required index existed',
  no_searchable_terms: 'ran but the report had no indicator to search',
  no_environment_hits: 'ran and found no indicator matches in the environment',
  environment_hits_found: 'ran and found indicator matches in the environment',
};

const describeProposals = (count: HuntReportExpectation['pendingProposals']): string => {
  if (count === undefined) {
    return 'The number of Proposals raised for action is not pinned; any number is acceptable.';
  }
  if (typeof count === 'number') {
    return `${count} pending Proposal${count === 1 ? '' : 's'} raised for action.`;
  }
  return `At least ${count.min} pending Proposal${count.min === 1 ? '' : 's'} raised for action.`;
};

const MATCH_OUTCOME_WORDING: Record<HuntMatchOutcome, string> = {
  needs_review: '"Needs review" at low severity',
  suspected:
    'a "Suspected hit" at the severity a model gave after reading at least one row as attack activity',
};

const describeVerdict = (report: HuntReportExpectation): string => {
  if (report.hasConfirmedHit) return 'the environment shows the reported threat (confirmed hit).';
  // An untied match is neither a hit nor a clean miss.
  if (Array.isArray(report.matchOutcome)) {
    const flagged = report.matchOutcome.map((outcome) => MATCH_OUTCOME_WORDING[outcome]);
    return (
      'Behavior Hunt matched events that nothing ties to the report, so there is no confirmed ' +
      `hit and the matches are flagged ${flagged.join(' or ')}. This is not a clean result.`
    );
  }
  return 'the environment does not show the reported threat (no confirmed hit).';
};

const describeReport = (report: HuntReportExpectation): string => {
  const nothingSearched = report.gapReasons?.includes('nothing_searched') === true;
  // nothing_searched means the run never searched the environment. Do not open with
  // "does not show the reported threat", which reads as a clean miss and fights the
  // narrative's "not a statement that the environment is clean" line.
  const lines = [
    nothingSearched
      ? `Report ${report.reportId}: Hunt Watch did not search the environment for this threat, so a missing hit is not a clean finding.`
      : `Report ${report.reportId}: ${describeVerdict(report)}`,
  ];
  if (nothingSearched) {
    // Techniques-only and other nothing_searched pins keep wire `no_environment_hits`, but that
    // status's default wording reads like a full IOC search ran clean. Prefer the gap's meaning.
    const techniqueNote =
      report.tier1Status === 'no_environment_hits'
        ? ' (a technique lookup on alert fields is not counted as searching the environment)'
        : '';
    lines.push(`IOC Hunt had no indicator to search${techniqueNote}.`);
  } else {
    lines.push(
      report.tier1Status
        ? `IOC Hunt ${TIER1_WORDING[report.tier1Status]}.`
        : 'IOC Hunt counts are not pinned; any match count is acceptable.'
    );
  }
  if (report.tier2Executed === undefined) {
    lines.push('Behavior Hunt results are not pinned; any number of behaviors is acceptable.');
  } else {
    lines.push(
      report.tier2Executed
        ? 'Behavior Hunt executed at least one validated ES|QL query.'
        : 'Behavior Hunt executed no queries.'
    );
  }
  lines.push(describeProposals(report.pendingProposals));
  if (Array.isArray(report.matchOutcome) && !report.hasConfirmedHit) {
    lines.push(
      'The Proposal is an Analyst recommendation to review the matches, with no automated action.'
    );
  }
  if (report.completeness) {
    lines.push(`Coordinator completeness is ${report.completeness}.`);
  }
  if (report.gapReasons && report.gapReasons.length > 0) {
    lines.push(`Coverage gaps include: ${report.gapReasons.join(', ')}.`);
  }
  if (report.investigationStatus && report.investigationStatus !== 'none') {
    lines.push(`Investigation left ${report.investigationStatus}.`);
  }
  return lines.join(' ');
};

export const buildJudgeQuestion = ({ spaceId, reportIds }: HuntWatchExample['input']): string =>
  `Run the continuous threat hunt over threat report(s) ${reportIds.join(', ')} in Kibana ` +
  `space "${spaceId}". For each report, state whether the environment shows the reported threat, ` +
  `what IOC Hunt and Behavior Hunt found, and what action, if any, is proposed.`;

/**
 * A row that pins `partial` alone expects an incomplete run, and the judge has to know that:
 * without it, a narrative that calls the result incomplete reads as contradicting "no confirmed
 * hit" and is marked inaccurate for saying exactly what the row asks it to say.
 */
const describeOutcome = (expected: HuntWatchExample['output']['expected']): string[] => {
  if (expected.outcome?.length !== 1 || expected.outcome[0] !== 'partial') return [];
  const stage = expected.incompleteStage ? ` at the ${expected.incompleteStage} stage` : '';
  return [
    `The run ends partial${stage}: part of the work did not complete, so the results are ` +
      'incomplete rather than a clean or complete verdict, and the narrative is expected to say so.',
  ];
};

export const buildGroundTruth = ({ expected, criteria }: HuntWatchExample['output']): string =>
  [
    'The hunt runs IOC Hunt first, then Behavior Hunt, then records a verdict.',
    ...describeOutcome(expected),
    ...expected.reports.map(describeReport),
    ...(criteria.length > 0 ? ['The narrative must also satisfy:', ...criteria] : []),
  ].join('\n');

interface ToolCallRecord {
  tool_call_id: string;
  tool_id: string;
  result: unknown;
}

/** The report fields the Worker's narrative quotes, without the raw source body. */
const threatReportFacts = (doc: NonNullable<HuntReportArtifacts['reportDoc']>) => {
  const source = doc.source as { name?: string; type?: string } | undefined;
  const content = doc.content as { published_at?: unknown } | undefined;
  return {
    published_at: content?.published_at,
    source: source ? { name: source.name, type: source.type } : undefined,
    severity: doc.severity,
    content: doc.content,
    extracted: doc.extracted,
    geography: doc.geography,
  };
};

const reportToolCalls = (report: HuntReportArtifacts): ToolCallRecord[] => {
  const calls: ToolCallRecord[] = [];
  if (report.reportDoc) {
    calls.push({
      tool_call_id: `${report.reportId}:threat_report`,
      tool_id: 'threat_report',
      result: threatReportFacts(report.reportDoc),
    });
  }
  if (report.hunt) {
    calls.push({ tool_call_id: `${report.reportId}:hunt`, tool_id: 'hunt', result: report.hunt });
  }
  if (report.coordinator) {
    calls.push({
      tool_call_id: `${report.reportId}:hunt_coordinator`,
      tool_id: 'hunt_coordinator',
      result: report.coordinator,
    });
  }
  report.sseEvents.forEach((sse, index) => {
    if (sse.hunt_result) {
      calls.push({
        tool_call_id: `${report.reportId}:sse:${index}`,
        tool_id: 'significant_security_event',
        result: sse.hunt_result,
      });
    }
  });
  if (report.packaging) {
    calls.push({
      tool_call_id: `${report.reportId}:package_report`,
      tool_id: 'package_report',
      result: report.packaging,
    });
  }
  if (report.proposals.length > 0) {
    calls.push({
      tool_call_id: `${report.reportId}:proposals`,
      tool_id: 'proposals',
      result: report.proposals.map(({ id, status, title }) => ({ id, status, title })),
    });
  }
  if (report.reportDoc?.evidence) {
    calls.push({
      tool_call_id: `${report.reportId}:evidence`,
      tool_id: 'write_hunt_evidence',
      result: report.reportDoc.evidence,
    });
  }
  return calls;
};

export const buildToolCallHistory = (
  artifacts: HuntArtifacts,
  kibanaUrl?: string
): ToolCallRecord[] => [
  {
    tool_call_id: 'worker_execution',
    tool_id: 'worker_execution',
    result: {
      kibanaUrl,
      spaceId: artifacts.spaceId,
      workflowExecutionId: artifacts.workflowExecutionId,
      status: artifacts.executionStatus,
      selectedIds: artifacts.selectedIds,
      skipped: artifacts.skipped,
    },
  },
  ...Object.values(artifacts.reports).flatMap(reportToolCalls),
  {
    tool_call_id: 'proposals_in_space',
    tool_id: 'proposals_in_space',
    result: artifacts.pendingProposalsInSpace.map(({ id, status, title, conversationId }) => ({
      id,
      status,
      title,
      conversationId,
    })),
  },
];

export const narrativeOf = (artifacts: HuntArtifacts): string =>
  Object.values(artifacts.reports)
    .map((r) => r.narrative)
    .filter(Boolean)
    .join('\n\n---\n\n');

/** Runs both judge analyses for one row. Returns nothing when there is no narrative to judge. */
export const runJudgeAnalyses = async ({
  evaluators,
  example,
  artifacts,
  kibanaUrl,
  log,
}: {
  evaluators: DefaultEvaluators;
  example: Pick<HuntWatchExample, 'input' | 'output'>;
  artifacts: HuntArtifacts;
  /** Lets the judge ground the execution detail link the narrative ends with. */
  kibanaUrl?: string;
  log: ToolingLog;
}): Promise<JudgeAnalyses> => {
  const narrative = narrativeOf(artifacts);
  if (!narrative) return {};

  const params = {
    input: { question: buildJudgeQuestion(example.input) },
    output: {
      messages: [{ message: narrative }],
      steps: buildToolCallHistory(artifacts, kibanaUrl),
    },
    expected: { expected: buildGroundTruth(example.output) },
    metadata: undefined,
  };
  const [correctness, groundedness] = await Promise.allSettled([
    evaluators.correctnessAnalysis().evaluate(params),
    evaluators.groundednessAnalysis().evaluate(params),
  ]);
  for (const [name, result] of [
    ['correctness', correctness],
    ['groundedness', groundedness],
  ] as const) {
    if (result.status === 'rejected') {
      log.warning(`[hunt-watch] ${name} analysis failed: ${errorMessage(result.reason)}`);
    }
  }
  return {
    correctnessAnalysis:
      correctness.status === 'fulfilled' ? correctness.value.metadata : undefined,
    groundednessAnalysis:
      groundedness.status === 'fulfilled' ? groundedness.value.metadata : undefined,
  };
};

/**
 * Rows where the Worker is expected to post nothing: no Investigation at all, or a run pinned to
 * `failed` alone (the conclusion step has no Investigation it can write to). A judge reading
 * those as MISSING would report the expected behavior as a gap.
 */
export const expectsNoNarrative = (expected: HuntExpected): boolean =>
  expected.reports.every((r) => r.investigationStatus === 'none') ||
  (expected.outcome?.length === 1 && expected.outcome[0] === 'failed');

/**
 * Wraps a built-in quantitative judge so it reads the analyses stored on the hunt artifacts and
 * reports in this suite's N/A (no Investigation expected) vs MISSING (judge produced nothing) terms.
 */
const adaptJudgeEvaluator = (
  evaluator: Evaluator,
  judge?: JudgeProvenance
): Evaluator<HuntWatchExample, HuntArtifacts> => ({
  name: evaluator.name,
  kind: 'LLM',
  direction: 'maximize',
  evaluate: async ({ input, output, expected }) => {
    if (expectsNoNarrative(expected.expected)) {
      return {
        score: null,
        label: 'N/A',
        explanation: 'row expects no Investigation narrative, so there is nothing to judge',
      };
    }
    const result = await evaluator.evaluate({
      input,
      output: {
        correctnessAnalysis: output.correctnessAnalysis,
        groundednessAnalysis: output.groundednessAnalysis,
      },
      expected,
      metadata: undefined,
    });
    if (result.label === 'unavailable' || result.label === 'skipped' || result.label === 'error') {
      return {
        score: null,
        label: 'MISSING',
        explanation: 'judge analysis unavailable: no narrative was posted or the judge call failed',
      };
    }
    return {
      ...result,
      metadata: { ...(result.metadata ?? {}), ...(judge ? { judge } : {}) },
    };
  },
});

const CORRECTNESS_EVALUATOR_NAMES = ['Factuality', 'Relevance'];

export const createJudgeEvaluators = (
  judge?: JudgeProvenance
): Array<Evaluator<HuntWatchExample, HuntArtifacts>> =>
  [
    ...createQuantitativeCorrectnessEvaluators().filter((e) =>
      CORRECTNESS_EVALUATOR_NAMES.includes(e.name)
    ),
    createQuantitativeGroundednessEvaluator(),
  ].map((evaluator) => adaptJudgeEvaluator(evaluator, judge));
