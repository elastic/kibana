/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@playwright/test';
import { buildModelFromConnector, evaluate, tags } from '@kbn/evals';
import {
  CONTEXT_ENGINE_ENABLED_SETTING_ID,
  CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID,
} from '@kbn/management-settings-ids';
import { DREAMING_EVENTS_SUITE_VERSION } from '../src/longmemeval/constants';
import { loadLongMemEvalSuiteData, resolveSelectedIds } from '../src/longmemeval/dataset';
import {
  createDreamingEventsEvaluators,
  toDreamingEventsDataset,
} from '../src/longmemeval/dreaming_events';
import { assessDreamingRun } from '../src/longmemeval/dreaming_events_checks';
import { fetchDreamingTemplate } from '../src/longmemeval/dreaming_template';
import { readBackScores } from '../src/longmemeval/score_read_back';
import { loadEisPrices } from '../src/longmemeval/spend';
import {
  cleanupDreamingEventsExample,
  createDreamingEventsTask,
  dreamingEventsIds,
  MAX_ATTEMPTS,
} from '../src/longmemeval/dreaming_events_task';
import { QUESTION_SETS } from '../src/longmemeval/question_sets';
import type { QuestionSetSize } from '../src/longmemeval/question_sets';
import { createRunGuard } from '../src/longmemeval/run_guard';
import { createLongMemEvalAnswerAccuracyEvaluator } from '../src/longmemeval/evaluators';

/**
 * Each LongMemEval-S history is saved as session events whose `event_at` is the session date
 * and whose text has no date, then dreamed with the run's model and asked its question. The
 * knowledge it writes should carry dates in the history's years, which the model can only know from
 * `occurred_at`. Questions run at once, each in a space of its own.
 */
const RUN_ID = Date.now().toString(36);
/**
 * Questions run at once inside this one job, each in a space of its own, so a whole run is one
 * execution and needs no shards. `EVAL_CONCURRENCY` sets it for a run.
 */
const DEFAULT_CONCURRENCY = 5;
const CONCURRENCY = Number.parseInt(process.env.EVAL_CONCURRENCY ?? '', 10) || DEFAULT_CONCURRENCY;
/** Per attempt, with room for questions slowing each other down. */
const MINUTES_PER_QUESTION = 12;
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';

/**
 * Registers the eval for one question set. `maxTestMinutes` caps the test timeout, which must stay
 * under the suite's `stepTimeoutInMinutes`.
 */
export const defineDreamingEventsEval = ({
  size,
  maxTestMinutes,
}: {
  size: QuestionSetSize;
  maxTestMinutes: number;
}): void => {
  const QUESTION_IDS = resolveSelectedIds(QUESTION_SETS[size]);
  const WAVES = Math.ceil(QUESTION_IDS.length / CONCURRENCY);
  const TEST_TIMEOUT_MS =
    Math.min(WAVES * MINUTES_PER_QUESTION * MAX_ATTEMPTS + 10, maxTestMinutes) * 60_000;

  evaluate.describe(
    `Context Engine Memory: LongMemEval-S events through transcript dreaming (${size} questions)`,
    { tag: tags.stateful.classic },
    () => {
      let initialMemorySetting: boolean | undefined;
      let initialEnabledSetting: boolean | undefined;

      evaluate.beforeAll(async ({ kbnClient }) => {
        const { data: global } = await kbnClient.request<{
          settings?: Record<string, { userValue?: boolean }>;
        }>({ method: 'GET', path: GLOBAL_SETTINGS_PATH });
        initialMemorySetting =
          global.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue;
        initialEnabledSetting = (await kbnClient.uiSettings.get(
          CONTEXT_ENGINE_ENABLED_SETTING_ID
        )) as boolean | undefined;

        await kbnClient.uiSettings.updateGlobal({
          [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true,
        });
        await kbnClient.uiSettings.update({ [CONTEXT_ENGINE_ENABLED_SETTING_ID]: true });
        await kbnClient.uiSettings.waitForEventualCacheRefresh();
      });

      evaluate.afterAll(async ({ kbnClient, esClient, log }) => {
        // Each attempt cleans up after itself, so this only catches what a stopped run left.
        for (const questionId of QUESTION_IDS) {
          for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
            await cleanupDreamingEventsExample({
              kbnClient,
              esClient,
              ids: dreamingEventsIds(RUN_ID, questionId, attempt),
              log,
            });
          }
        }
        await kbnClient.uiSettings.update({
          [CONTEXT_ENGINE_ENABLED_SETTING_ID]: initialEnabledSetting ?? false,
        });
        if (initialMemorySetting === undefined) {
          await kbnClient.request({
            method: 'DELETE',
            path: `${GLOBAL_SETTINGS_PATH}/${CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID}`,
          });
        } else {
          await kbnClient.uiSettings.updateGlobal({
            [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: initialMemorySetting,
          });
        }
      });

      evaluate(
        'dreaming works relative dates out from when the events happened',
        async ({
          esClient,
          evalsClient,
          evaluationConnector,
          executorClient,
          inferenceClient,
          kbnClient,
          connector,
          log,
        }) => {
          evaluate.setTimeout(TEST_TIMEOUT_MS);

          const { dataset, histories } = await loadLongMemEvalSuiteData({
            log,
            selectedIds: QUESTION_IDS,
          });

          const dreamingTemplate = await fetchDreamingTemplate({ kbnClient });
          log.info(
            `Dreaming template ${dreamingTemplate.id}, config ${dreamingTemplate.configHash}`
          );

          const prices = await loadEisPrices(log);

          const guard = createRunGuard({ questions: QUESTION_IDS.length });
          const [result] = await executorClient.runExperiment(
            {
              datasets: [toDreamingEventsDataset({ dataset, size })],
              task: createDreamingEventsTask({
                kbnClient,
                esClient,
                connectorId: connector.id,
                modelId: buildModelFromConnector(connector).id ?? connector.id,
                histories,
                dreamingTemplate,
                prices,
                runId: RUN_ID,
                guard,
                log,
              }),
              concurrency: CONCURRENCY,
              metadata: {
                suiteVersion: DREAMING_EVENTS_SUITE_VERSION,
                questionCount: QUESTION_IDS.length,
              },
            },
            [
              ...createDreamingEventsEvaluators(),
              createLongMemEvalAnswerAccuracyEvaluator({
                inferenceClient: inferenceClient.bindTo({ connectorId: evaluationConnector.id }),
                evaluationConnector,
                log,
              }),
            ]
          );

          const runs = Object.values(result.runs);
          const persistedScores = await readBackScores({
            read: () => evalsClient.getExperimentScores(result.id),
            isComplete: (scores) =>
              assessDreamingRun({ selectedIds: QUESTION_IDS, runs, persistedScores: scores })
                .problems.length === 0,
          });
          const assessment = assessDreamingRun({
            selectedIds: QUESTION_IDS,
            runs,
            persistedScores,
          });

          log.info(
            `Dreaming events: ${QUESTION_IDS.length} questions, ${assessment.knowledgeCount} knowledge indicators, ${assessment.persistedScored} persisted scores; experiment ${result.id}`
          );
          if (assessment.retriedIds.length > 0) {
            log.warning(
              `${assessment.retriedIds.length} of ${QUESTION_IDS.length} questions needed another attempt: ${assessment.retriedIds.join(', ')}`
            );
          }

          const {
            budget: { size: budgetSize, used, denied },
            stopReason,
          } = guard.summary();
          log.info(
            `Retry budget: used ${used.length} of ${budgetSize}${used.length > 0 ? ` (${used.map((reason) => reason.slice(0, 80)).join('; ')})` : ''}`
          );
          if (denied.length > 0) {
            log.warning(
              `The retry budget was spent, so ${denied.length} retries were refused: ${denied.map((reason) => reason.slice(0, 80)).join('; ')}`
            );
          }
          if (stopReason) {
            log.warning(`The run stopped starting questions because ${stopReason}`);
          }

          expect(assessment.problems).toEqual([]);
        }
      );
    }
  );
};
