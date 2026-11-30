/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../../utils/dataset_judge';
import type { InvestigationJudgeOutput } from '../../../utils/investigation_types';
import { buildJudgeInputs, NO_TRAJECTORY_EXPLANATION } from '../../../utils/judge_inputs';
import { createRunMemo } from '../../../utils/run_memo';
import { ToolCallHealthJudgePrompt } from './prompt';

const TOOL_CALLS_FAILED_EVALUATOR = 'tool_calls_failed';
const TOOL_CALLS_EMPTY_EVALUATOR = 'tool_calls_empty';

interface ToolCallIssue {
  step: number;
  reason: string;
}

interface ToolCallHealth {
  failed: ToolCallIssue[];
  empty: ToolCallIssue[];
}

/** Valid, unique issues for steps that exist in the trajectory, in step order. */
const toToolCallIssues = (
  issues: ToolCallIssue[] | undefined,
  stepCount: number,
  excludedSteps: ReadonlySet<number> = new Set()
): ToolCallIssue[] => {
  const byStep = new Map<number, ToolCallIssue>();
  for (const { step, reason } of Array.isArray(issues) ? issues : []) {
    if (!Number.isInteger(step) || step < 1 || step > stepCount) continue;
    if (excludedSteps.has(step) || byStep.has(step)) continue;
    byStep.set(step, { step, reason: String(reason ?? '') });
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step);
};

const toolCallIssueResult = (
  issues: ToolCallIssue[],
  output: InvestigationJudgeOutput,
  noun: string
) => ({
  score: issues.length,
  label: issues.length > 0 ? noun : 'none',
  explanation:
    issues.length > 0
      ? issues.map(({ step, reason }) => `step ${step}: ${reason}`).join('\n')
      : `No ${noun} tool calls.`,
  metadata: { steps: issues.map(({ step }) => step), total_tool_calls: output.tool_call_count },
});

/** The task keeps only the trajectory prefix that fits its size budget, so it can be shorter than the run. */
const isTrajectoryTruncated = ({
  tool_call_trajectory: trajectory,
  tool_call_count: toolCallCount,
}: InvestigationJudgeOutput): boolean =>
  toolCallCount !== undefined && (trajectory?.length ?? 0) < toolCallCount;

/**
 * `tool_calls_failed` and `tool_calls_empty`, from one LLM read of the trajectory. The default
 * error format isn't enough: a tool can report success while returning only metadata and an empty
 * list, which is still a failed use of the tool.
 */
export const createToolCallHealthEvaluators = (invokeJudge: InvokeDatasetJudge): DatasetJudge[] => {
  const memo = createRunMemo<ToolCallHealth>();
  const assess = (
    output: InvestigationJudgeOutput,
    question: string,
    trajectory: string
  ): Promise<ToolCallHealth> =>
    memo(output, async () => {
      const result = await invokeJudge<{
        failed_calls?: ToolCallIssue[];
        empty_calls?: ToolCallIssue[];
      }>('tool_call_health', ToolCallHealthJudgePrompt, { question, trajectory });
      const stepCount = output.tool_call_trajectory?.length ?? 0;
      const failed = toToolCallIssues(result.failed_calls, stepCount);
      const failedSteps = new Set(failed.map(({ step }) => step));
      return { failed, empty: toToolCallIssues(result.empty_calls, stepCount, failedSteps) };
    });

  const create = (
    name: string,
    noun: string,
    pick: (health: ToolCallHealth) => ToolCallIssue[]
  ): DatasetJudge => ({
    name,
    kind: 'LLM',
    direction: 'minimize',
    evaluate: async ({ input, output, expected, metadata }) => {
      const judge = buildJudgeInputs(input, output, expected, metadata);
      if (!judge.trajectory) {
        return { score: null, label: 'n/a', explanation: NO_TRAJECTORY_EXPLANATION };
      }
      if (isTrajectoryTruncated(output)) {
        return {
          score: null,
          label: 'n/a',
          explanation: `Only ${output.tool_call_trajectory?.length} of ${output.tool_call_count} tool calls were captured, so a count of failed or empty calls would miss the rest.`,
        };
      }
      const health = await assess(output, judge.question, judge.trajectory);
      return toolCallIssueResult(pick(health), output, noun);
    },
  });

  return [
    create(TOOL_CALLS_FAILED_EVALUATOR, 'failed', ({ failed }) => failed),
    create(TOOL_CALLS_EMPTY_EVALUATOR, 'no-data', ({ empty }) => empty),
  ];
};
