/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoundInferenceClient } from '@kbn/inference-common';
import { ShortIdTable } from '@kbn/inference-common';
import type { ToolingLog } from '@kbn/tooling-log';
import { difference, sumBy, uniqBy } from 'lodash';
import { executeUntilValid } from '@kbn/inference-prompt-utils';
import type { Evaluator } from '../../types';
import { LlmCriteriaEvaluationPrompt } from './prompt';

type EvaluationCriterionText = string;

export interface EvaluationCriterionStructured {
  id: string;
  text: string;
  score?: number;
}

export type EvaluationCriterion = EvaluationCriterionStructured | EvaluationCriterionText;

const toStructuredCriteria = (criteria: EvaluationCriterion[]) => {
  const table = new ShortIdTable();
  return criteria.map((criterion) => {
    if (typeof criterion === 'string') {
      return {
        id: table.take(criterion),
        text: criterion,
        score: 1,
      };
    }

    return {
      id: criterion.id,
      text: criterion.text,
      score: criterion.score ?? 1,
    };
  });
};

/** The example's own criteria, `output.rubrics`, for a judge created without any. */
const readRubrics = (expected: unknown): string[] => {
  const rubrics = (expected as { rubrics?: unknown } | null | undefined)?.rubrics;
  return Array.isArray(rubrics)
    ? rubrics.filter(
        (rubric): rubric is string => typeof rubric === 'string' && rubric.trim() !== ''
      )
    : [];
};

/**
 * Judges the output against criteria. A judge created without criteria reads each example's
 * `output.rubrics` instead.
 */
export function createCriteriaEvaluator({
  inferenceClient,
  criteria,
  log,
}: {
  inferenceClient: BoundInferenceClient;
  criteria?: EvaluationCriterion[];
  log: ToolingLog;
}): Evaluator {
  const fixedCriteria = criteria?.length ? toStructuredCriteria(criteria) : undefined;

  return {
    evaluate: async ({ input, output, expected, metadata }) => {
      const structuredCriteria = fixedCriteria ?? toStructuredCriteria(readRubrics(expected));
      if (structuredCriteria.length === 0) {
        return {
          score: null,
          label: 'unavailable',
          explanation: 'No criteria were given and the example has no rubrics',
        };
      }
      const criteriaById = new Map(
        structuredCriteria.map((criterion) => [criterion.id, criterion])
      );

      function toScores(
        evaluatedCriteria: Array<{ id: string; result: 'PASS' | 'FAIL' | 'N/A'; reason?: string }>
      ) {
        const evaluations = uniqBy(evaluatedCriteria, (criterion) => criterion.id);

        const evaluatedCriteriaIds = evaluations.map((evaluation) => evaluation.id);

        const criteriaIds = Array.from(criteriaById.keys());

        const unscored = difference(criteriaIds, evaluatedCriteriaIds);

        if (unscored.length) {
          throw new Error(`Missing scores for ${unscored.join(', ')}`);
        }

        return evaluations.map((evaluation) => {
          const criterion = criteriaById.get(evaluation.id);
          if (!criterion) {
            throw new Error(`Could not find criterion for id "${evaluation.id}"`);
          }

          return {
            criterion,
            evaluation,
          };
        });
      }

      async function scoreTask() {
        const response = await executeUntilValid({
          prompt: LlmCriteriaEvaluationPrompt,
          inferenceClient,
          input: {
            input: JSON.stringify(input ?? {}),
            output: JSON.stringify(output),
            metadata: metadata != null ? JSON.stringify(metadata) : undefined,
            criteria: structuredCriteria.map((criterion) => {
              return `${criterion.id}: ${criterion.text}`;
            }),
          },
          finalToolChoice: {
            function: 'score',
          },
          maxRetries: 3,
          toolCallbacks: {
            score: async (toolCall) => {
              return {
                response: {
                  scores: toScores(toolCall.function.arguments.criteria),
                },
              };
            },
          },
        });

        return response;
      }

      const { toolCalls } = await scoreTask();

      const results = toolCalls.flatMap((toolCall) =>
        toScores(toolCall.function.arguments.criteria)
      );

      function normalize(val: number) {
        if (!isFinite(val)) {
          return 0;
        }
        return val;
      }

      const maxScore = sumBy(structuredCriteria, (criterion) => criterion.score);

      const successful = results.filter(({ evaluation }) => evaluation.result === 'PASS');
      const failed = results.filter(({ evaluation }) => evaluation.result === 'FAIL');
      const notApplicable = results.filter(({ evaluation }) => evaluation.result === 'N/A');

      const totalScore = sumBy(
        successful.concat(notApplicable),
        ({ criterion }) => criterion.score
      );

      return {
        explanation: results
          .map(({ evaluation, criterion }) => {
            return `"${criterion.id}": ${evaluation.reason ?? 'No explanation given'}`;
          })
          .join('\n'),
        label: null,
        metadata: {
          successful: sumBy(successful, ({ criterion }) => criterion.score),
          failed: sumBy(failed, ({ criterion }) => criterion.score),
          not_applicable: sumBy(notApplicable, ({ criterion }) => criterion.score),
          criteria: results.map(({ criterion, evaluation }) => ({
            id: criterion.id,
            result: evaluation.result,
            reason: evaluation.reason ?? null,
            weight: criterion.score,
          })),
        },
        score: normalize(totalScore / maxScore),
      };
    },
    kind: 'LLM',
    direction: 'maximize',
    name: 'criteria',
  };
}
