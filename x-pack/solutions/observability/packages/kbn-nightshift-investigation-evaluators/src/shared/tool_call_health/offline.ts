/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvokeDatasetJudge, DatasetJudge } from '../../utils/dataset_judge';
import type { InvestigationJudgeOutput } from '../../utils/investigation_types';
import { NO_TRAJECTORY_EXPLANATION } from '../../utils/judge_inputs';
import { createRunMemo } from '../../utils/run_memo';
import { assessToolCallHealth } from '.';

const TOOL_CALLS_FAILED_EVALUATOR = 'tool_calls_failed';
const TOOL_CALLS_EMPTY_EVALUATOR = 'tool_calls_empty';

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
  const memo = createRunMemo<Awaited<ReturnType<typeof assessToolCallHealth>>>();
  const create = (name: string, key: 'failed' | 'empty', noun: string): DatasetJudge => ({
    name,
    kind: 'LLM',
    direction: 'minimize',
    evaluate: async ({ input, output }) => {
      const trajectory = output.tool_call_trajectory;
      if (!trajectory?.length)
        return { score: null, label: 'n/a', explanation: NO_TRAJECTORY_EXPLANATION };
      if (isTrajectoryTruncated(output)) {
        return {
          score: null,
          label: 'n/a',
          explanation: `Only ${output.tool_call_trajectory?.length} of ${output.tool_call_count} tool calls were captured, so a count of failed or empty calls would miss the rest.`,
        };
      }
      const health = await memo(output, () =>
        assessToolCallHealth(
          {
            input: { message: output.query || input.question },
            steps: trajectory.map(({ tool_id: toolId, params, result }) => ({
              tool_id: toolId,
              arguments: params,
              result,
            })),
          },
          async ({ prompt, input: promptInput, toolName, outputSchema }) =>
            outputSchema.parse(await invokeJudge('tool_call_health', prompt, promptInput, toolName))
        )
      );
      if (health.skipped !== undefined) {
        return { score: null, label: 'n/a', explanation: health.skipped };
      }
      const { steps, explanation } = health[key];
      return {
        score: steps.length,
        label: steps.length ? noun : 'none',
        explanation,
        metadata: { steps, total_tool_calls: output.tool_call_count },
      };
    },
  });

  return [
    create(TOOL_CALLS_FAILED_EVALUATOR, 'failed', 'failed'),
    create(TOOL_CALLS_EMPTY_EVALUATOR, 'empty', 'no-data'),
  ];
};
