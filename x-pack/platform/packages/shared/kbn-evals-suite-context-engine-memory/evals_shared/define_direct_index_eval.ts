/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@playwright/test';
import { agentBuilderDefaultAgentId } from '@kbn/agent-builder-common';
import { buildModelFromConnector, evaluate, tags } from '@kbn/evals';
import {
  ARM_ID,
  EVALUATOR_NAME,
  INDEX_SCHEMA_VERSION,
  PROMPT_VERSION,
  directIndexDatasetName,
  SUITE_VERSION,
} from '../src/longmemeval/constants';
import { loadLongMemEvalSuiteData, resolveSelectedIds } from '../src/longmemeval/dataset';
import {
  createEvidenceSessionRecallEvaluator,
  createLongMemEvalAnswerAccuracyEvaluator,
  createUsedEsqlEvaluator,
} from '../src/longmemeval/evaluators';
import {
  assertDirectIndexSearchable,
  deleteDirectIndex,
  isDirectIndexPresent,
} from '../src/longmemeval/index_store';
import { QUESTION_SETS } from '../src/longmemeval/question_sets';
import type { QuestionSetSize } from '../src/longmemeval/question_sets';
import { assessRun } from '../src/longmemeval/run_checks';
import { readBackScores } from '../src/longmemeval/score_read_back';
import { createLongMemEvalTask } from '../src/longmemeval/task';

/**
 * Registers the eval for one question set. The questions run one after another, because every one
 * replaces the single index, so `maxTestMinutes` caps a test that grows with the set.
 */
export const defineDirectIndexEval = ({
  size,
  maxTestMinutes,
}: {
  size: QuestionSetSize;
  maxTestMinutes: number;
}): void => {
  evaluate.describe(
    `Context Engine Memory: LongMemEval-S direct index (${size} questions)`,
    { tag: tags.stateful.classic },
    () => {
      evaluate.beforeAll(async ({ esClient }) => {
        await deleteDirectIndex(esClient);
      });

      evaluate.afterAll(async ({ esClient }) => {
        await deleteDirectIndex(esClient);
      });

      evaluate(
        'answers LongMemEval-S questions from a directly indexed history',
        async ({
          agentBuilderClient,
          esClient,
          evalsClient,
          evaluationConnector,
          executorClient,
          inferenceClient,
          log,
        }) => {
          evaluate.setTimeout(maxTestMinutes * 60_000);

          const selectedIds = resolveSelectedIds(QUESTION_SETS[size]);
          const { dataset, histories } = await loadLongMemEvalSuiteData({ log, selectedIds });

          const firstHistory = histories.get(selectedIds[0]);
          if (!firstHistory) {
            throw new Error(`No history loaded for ${selectedIds[0]}.`);
          }
          await assertDirectIndexSearchable(esClient, firstHistory);

          const judgeInferenceClient = inferenceClient.bindTo({
            connectorId: evaluationConnector.id,
          });

          const [result] = await executorClient.runExperiment(
            {
              datasets: [{ ...dataset, name: directIndexDatasetName(size) }],
              task: createLongMemEvalTask({
                agentBuilderClient,
                agentId: agentBuilderDefaultAgentId,
                esClient,
                histories,
                log,
              }),
              // Every example replaces the single index, so examples must not overlap.
              concurrency: 1,
              metadata: {
                suiteVersion: SUITE_VERSION,
                promptVersion: PROMPT_VERSION,
                indexSchemaVersion: INDEX_SCHEMA_VERSION,
                armId: ARM_ID,
                agentId: agentBuilderDefaultAgentId,
              },
            },
            [
              createLongMemEvalAnswerAccuracyEvaluator({
                inferenceClient: judgeInferenceClient,
                evaluationConnector,
                log,
              }),
              createEvidenceSessionRecallEvaluator(),
              createUsedEsqlEvaluator(),
            ]
          );

          const persistedScores = await readBackScores({
            read: () => evalsClient.getExperimentScores(result.id),
            isComplete: (scores) =>
              scores.filter(
                ({ evaluator }) =>
                  evaluator.name === EVALUATOR_NAME && typeof evaluator.score === 'number'
              ).length >= selectedIds.length,
          });

          const assessment = assessRun({
            selectedIds,
            runs: Object.values(result.runs),
            evaluationRuns: result.evaluationRuns,
            persistedScores,
            judgeModelId: buildModelFromConnector(evaluationConnector).id,
          });
          log.info(
            `LongMemEval coverage: ${assessment.validTaskOutputs}/${assessment.selected} valid (${assessment.coveragePct}%), ${assessment.scored} judged, ${assessment.persistedScored} persisted; experiment ${result.id}`
          );
          for (const run of Object.values(result.runs)) {
            log.info(
              `LongMemEval run ${JSON.stringify({
                id: run.metadata?.externalId,
                output: run.output,
              })}`
            );
          }

          expect(assessment.problems).toEqual([]);
          expect(await isDirectIndexPresent(esClient)).toBe(false);
        }
      );
    }
  );
};
