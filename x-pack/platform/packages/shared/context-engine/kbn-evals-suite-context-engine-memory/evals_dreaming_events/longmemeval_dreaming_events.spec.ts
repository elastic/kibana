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
import { deleteAnswerAgent } from '../src/longmemeval/answering';
import {
  DREAMING_EVENTS_QUESTION_ID,
  DREAMING_EVENTS_SUITE_VERSION,
} from '../src/longmemeval/constants';
import { loadLongMemEvalSuiteData } from '../src/longmemeval/dataset';
import {
  createDreamingEventsEvaluators,
  toDreamingEventsDataset,
} from '../src/longmemeval/dreaming_events';
import { assessDreamingRun } from '../src/longmemeval/dreaming_events_checks';
import {
  AI_INDEX_PATH,
  EVENTS_STREAM,
  KIBANA_ORIGIN_HEADERS,
  PUBLIC_HEADERS,
  createDreamingEventsTask,
  dreamingEventsIds,
} from '../src/longmemeval/dreaming_events_task';
import { createLongMemEvalAnswerAccuracyEvaluator } from '../src/longmemeval/evaluators';
import type { PersistedScoreLike } from '../src/longmemeval/run_checks';

/**
 * Spike: one LongMemEval-S history is saved as session events whose `event_at` is the session date
 * and whose text has no date, then dreamed with the run's model. The knowledge it writes should
 * carry dates in the history's years, which the model can only know from `occurred_at`.
 */
const IDS = dreamingEventsIds(Date.now().toString(36));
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
      const results = await Promise.allSettled([
        kbnClient.request({
          method: 'DELETE',
          path: `${AI_INDEX_PATH}/${IDS.aiIndexId}?delete_knowledge_indicators=true&delete_automations=true`,
          headers: PUBLIC_HEADERS,
        }),
        deleteAnswerAgent({ kbnClient, agentId: IDS.answerAgentId }),
        esClient.indices.delete({ index: IDS.backingIndex }, { ignore: [404] }),
        esClient.deleteByQuery(
          {
            index: EVENTS_STREAM,
            query: { term: { ai_index_id: IDS.aiIndexId } },
            refresh: true,
            conflicts: 'proceed',
          },
          { headers: KIBANA_ORIGIN_HEADERS, ignore: [404] }
        ),
      ]);
      for (const result of results) {
        if (result.status === 'rejected') {
          log.warning(`Dreaming spike cleanup step failed: ${String(result.reason)}`);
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
        agentBuilderClient,
        esClient,
        evalsClient,
        evaluationConnector,
        executorClient,
        inferenceClient,
        kbnClient,
        connector,
        log,
      }) => {
        evaluate.setTimeout(55 * 60_000);

        const { dataset, histories } = await loadLongMemEvalSuiteData({
          log,
          selectedIds: [DREAMING_EVENTS_QUESTION_ID],
        });
        const history = histories.get(DREAMING_EVENTS_QUESTION_ID);
        if (!history) {
          throw new Error(`No history loaded for ${DREAMING_EVENTS_QUESTION_ID}.`);
        }

        const [result] = await executorClient.runExperiment(
          {
            datasets: [toDreamingEventsDataset({ dataset })],
            task: createDreamingEventsTask({
              kbnClient,
              esClient,
              agentBuilderClient,
              connectorId: connector.id,
              modelId: buildModelFromConnector(connector).id ?? connector.id,
              history,
              ids: IDS,
              log,
            }),
            // The example uses one AI index, so examples must not overlap.
            concurrency: 1,
            metadata: {
              suiteVersion: DREAMING_EVENTS_SUITE_VERSION,
              questionId: DREAMING_EVENTS_QUESTION_ID,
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

        // Score export only logs a warning on failure, so read the scores back.
        let persistedScores: PersistedScoreLike[] = [];
        for (let attempt = 1; attempt <= SCORE_READ_BACK_ATTEMPTS; attempt++) {
          persistedScores = await evalsClient.getExperimentScores(result.id);
          if (persistedScores.length > 0) {
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, SCORE_READ_BACK_INTERVAL_MS));
        }

        const runs = Object.values(result.runs);
        const assessment = assessDreamingRun({
          questionId: DREAMING_EVENTS_QUESTION_ID,
          runs,
          persistedScores,
        });
        log.info(
          `Dreaming events: ${assessment.knowledgeCount} knowledge indicators, ${assessment.persistedScored} persisted scores; experiment ${result.id}`
        );
        for (const run of runs) {
          log.info(`Dreaming events run ${JSON.stringify({ output: run.output })}`);
        }

        expect(assessment.problems).toEqual([]);
      }
    );
  }
);
