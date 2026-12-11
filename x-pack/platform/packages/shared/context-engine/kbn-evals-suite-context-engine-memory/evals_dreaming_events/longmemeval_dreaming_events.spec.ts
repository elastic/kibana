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
import {
  DREAMING_EVENTS_QUESTION_IDS,
  DREAMING_EVENTS_SUITE_VERSION,
} from '../src/longmemeval/constants';
import { loadLongMemEvalSuiteData, resolveSelectedIds } from '../src/longmemeval/dataset';
import {
  createDreamingEventsEvaluators,
  toDreamingEventsDataset,
} from '../src/longmemeval/dreaming_events';
import { assessDreamingRun } from '../src/longmemeval/dreaming_events_checks';
import {
  cleanupDreamingEventsExample,
  createDreamingEventsTask,
  dreamingEventsIds,
  MAX_ATTEMPTS,
} from '../src/longmemeval/dreaming_events_task';
import { createLongMemEvalAnswerAccuracyEvaluator } from '../src/longmemeval/evaluators';
import type { PersistedScoreLike } from '../src/longmemeval/run_checks';

/**
 * Spike: each LongMemEval-S history is saved as session events whose `event_at` is the session date
 * and whose text has no date, then dreamed with the run's model and asked its question. The
 * knowledge it writes should carry dates in the history's years, which the model can only know from
 * `occurred_at`. Questions run at once, each in a space of its own.
 */
const RUN_ID = Date.now().toString(36);
const QUESTION_IDS = resolveSelectedIds(DREAMING_EVENTS_QUESTION_IDS);
/**
 * Questions run at once inside this one job, each in a space of its own, so a whole run is one
 * execution and needs no shards. `EVAL_CONCURRENCY` sets it for a run.
 */
const DEFAULT_CONCURRENCY = 5;
const CONCURRENCY = Number.parseInt(process.env.EVAL_CONCURRENCY ?? '', 10) || DEFAULT_CONCURRENCY;
/** Per attempt, with room for questions slowing each other down. */
const MINUTES_PER_QUESTION = 12;
const WAVES = Math.ceil(QUESTION_IDS.length / CONCURRENCY);
const TEST_TIMEOUT_MS = (WAVES * MINUTES_PER_QUESTION * MAX_ATTEMPTS + 10) * 60_000;
const GLOBAL_SETTINGS_PATH = '/internal/kibana/global_settings';
const SCORE_READ_BACK_ATTEMPTS = 12;
const SCORE_READ_BACK_INTERVAL_MS = 5_000;

evaluate.describe(
  'Context Engine Memory: LongMemEval-S events through transcript dreaming',
  { tag: tags.stateful.classic },
  () => {
    let initialMemorySetting: boolean | undefined;
    let initialEnabledSetting: boolean | undefined;

    evaluate.beforeAll(async ({ kbnClient }) => {
      const { data: global } = await kbnClient.request<{
        settings?: Record<string, { userValue?: boolean }>;
      }>({ method: 'GET', path: GLOBAL_SETTINGS_PATH });
      initialMemorySetting = global.settings?.[CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]?.userValue;
      initialEnabledSetting = (await kbnClient.uiSettings.get(
        CONTEXT_ENGINE_ENABLED_SETTING_ID
      )) as boolean | undefined;

      await kbnClient.uiSettings.updateGlobal({ [CONTEXT_ENGINE_MEMORY_ENABLED_SETTING_ID]: true });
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

        const [result] = await executorClient.runExperiment(
          {
            datasets: [toDreamingEventsDataset({ dataset })],
            task: createDreamingEventsTask({
              kbnClient,
              esClient,
              connectorId: connector.id,
              modelId: buildModelFromConnector(connector).id ?? connector.id,
              histories,
              runId: RUN_ID,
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

        // Score export only logs a warning on failure, so read the scores back until they are all there.
        const runs = Object.values(result.runs);
        let persistedScores: PersistedScoreLike[] = [];
        let assessment = assessDreamingRun({ selectedIds: QUESTION_IDS, runs, persistedScores });
        for (let attempt = 1; attempt <= SCORE_READ_BACK_ATTEMPTS; attempt++) {
          persistedScores = await evalsClient.getExperimentScores(result.id);
          assessment = assessDreamingRun({ selectedIds: QUESTION_IDS, runs, persistedScores });
          if (assessment.problems.length === 0) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, SCORE_READ_BACK_INTERVAL_MS));
        }

        log.info(
          `Dreaming events: ${QUESTION_IDS.length} questions, ${assessment.knowledgeCount} knowledge indicators, ${assessment.persistedScored} persisted scores; experiment ${result.id}`
        );
        if (assessment.retriedIds.length > 0) {
          log.warning(
            `${assessment.retriedIds.length} of ${QUESTION_IDS.length} questions needed another attempt: ${assessment.retriedIds.join(', ')}`
          );
        }

        expect(assessment.problems).toEqual([]);
      }
    );
  }
);
