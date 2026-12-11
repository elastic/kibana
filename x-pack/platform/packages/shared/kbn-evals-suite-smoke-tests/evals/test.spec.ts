/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { randomUUID } from 'crypto';
import { expect } from '@playwright/test';
import { MessageRole } from '@kbn/inference-common';
import type { Evaluator } from '@kbn/evals';
import { evaluate, tags } from '@kbn/evals';
import { replaySnapshot, createGcsRepository } from '@kbn/es-snapshot-loader';
import type { LoadResult } from '@kbn/es-snapshot-loader';

interface TaskOutput {
  response: string | undefined;
}

evaluate.describe('kbn-evals framework smoke tests', { tag: tags.stateful.classic }, () => {
  evaluate('smoke tests: dataset lifecycle', async ({ evalsClient, log }) => {
    // Names are only unique within a space, and several smoke runs can be in
    // flight against the same deployment.
    const datasetName = `smoke tests: dataset lifecycle ${randomUUID()}`;
    const description = 'Verifies dataset create, update and delete for @kbn/evals';
    let datasetToCleanUp: string | undefined;

    try {
      const datasetId = await evalsClient.upsertDataset({
        name: datasetName,
        description,
        examples: [{ input: { prompt: 'first' } }],
      });
      datasetToCleanUp = datasetId;

      const created = await evalsClient.getDatasetByName(datasetName);
      expect(created?.id).toBe(datasetId);
      expect(created?.examples).toHaveLength(1);

      // This test reports no scores, so the results table can't speak for it.
      // Each phase says it finished, leaving a failed run pointed at the call
      // that broke rather than at the whole lifecycle.
      log.info(`🧪 Created dataset "${datasetName}" as ${datasetId} with 1 example`);

      // A second upsert has to land on the same dataset: scores are stamped
      // with this id, so a new one each run would detach them.
      const updatedId = await evalsClient.upsertDataset({
        name: datasetName,
        description,
        examples: [{ input: { prompt: 'first' } }, { input: { prompt: 'second' } }],
      });
      expect(updatedId).toBe(datasetId);

      const updated = await evalsClient.getDatasetByName(datasetName);
      expect(updated?.examples).toHaveLength(2);

      log.info(`🔧 Upserted the same dataset again, now holding 2 examples`);

      // The dataset was never shared, since this creates it without naming any
      // spaces, so the delete is a real one wherever the run works.
      const { unshared } = await evalsClient.deleteDataset(datasetId);
      expect(unshared).toBe(false);
      expect(await evalsClient.getDatasetByName(datasetName)).toBeNull();

      log.success(`🧹 Deleted ${datasetId}: dataset lifecycle verified`);

      datasetToCleanUp = undefined;
    } finally {
      if (datasetToCleanUp) {
        // A failed assertion above would otherwise leave the dataset behind on
        // a shared deployment.
        await evalsClient.deleteDataset(datasetToCleanUp).catch((error: Error) => {
          log.warning(`Failed to clean up dataset "${datasetName}": ${error.message}`);
        });
      }
    }
  });

  evaluate(
    'smoke tests: score ingestion and code evaluator',
    async ({ executorClient, inferenceClient }) => {
      const evaluators: Evaluator[] = [
        {
          name: 'ContainsKibana',
          kind: 'CODE' as const,
          direction: 'maximize',
          evaluate: async ({ output }) => ({
            score: String((output as TaskOutput)?.response ?? '')
              .toLowerCase()
              .includes('kibana')
              ? 1
              : 0,
          }),
        },
      ];

      const result = await executorClient.runExperiment(
        {
          datasets: [
            {
              name: 'smoke tests: score ingestion and code evaluator',
              description: 'Verifies score ingestion and CODE evaluator execution for @kbn/evals',
              examples: [{ input: { prompt: 'Reply with only the single word: KIBANA' } }],
            },
          ],
          task: async (example) => {
            const { prompt } = example.input! as { prompt: string };
            const response = await inferenceClient.chatComplete({
              stream: false,
              messages: [{ role: MessageRole.User, content: prompt }],
            });
            return { response: response.content };
          },
        },
        evaluators
      );
      expect(result[0].evaluationRuns.length).toBeGreaterThan(0);
      const scores = result[0].evaluationRuns.map((r) => r.result?.score);
      expect(scores.every((s) => s !== undefined)).toBe(true);
    }
  );

  evaluate('smoke tests: llm-judge', async ({ executorClient, inferenceClient, evaluators }) => {
    const result = await executorClient.runExperiment(
      {
        datasets: [
          {
            name: 'smoke tests: llm-judge',
            description: 'Verifies LLM-as-judge criteria evaluator execution for @kbn/evals',
            examples: [
              {
                input: { prompt: 'What is 2 + 2? Answer with just the number.' } as {
                  prompt: string;
                },
              },
            ],
          },
        ],
        task: async (example) => {
          const { prompt } = example.input! as { prompt: string };
          const response = await inferenceClient.chatComplete({
            stream: false,
            messages: [{ role: MessageRole.User, content: prompt }],
          });
          return { response: response.content };
        },
      },
      [
        {
          ...evaluators.criteria(['The response contains the number 4 or the word "four"']),
          name: 'Criteria',
        },
      ]
    );
    expect(result[0].evaluationRuns.length).toBeGreaterThan(0);
    const scores = result[0].evaluationRuns.map((r) => r.result?.score);
    expect(scores.some((s) => typeof s === 'number' && s > 0)).toBe(true);
  });

  evaluate(
    'smoke tests: trace-retrieval',
    async ({ executorClient, inferenceClient, evaluators }) => {
      const { inputTokens, outputTokens, estimatedCost, latency } = evaluators.traceBasedEvaluators;

      const result = await executorClient.runExperiment(
        {
          datasets: [
            {
              name: 'smoke tests: trace-retrieval',
              description: 'Verifies that task traces are stored and retrievable',
              examples: [{ input: { prompt: 'Say the word hello.' } as { prompt: string } }],
            },
          ],
          task: async (example) => {
            const { prompt } = example.input! as { prompt: string };
            const response = await inferenceClient.chatComplete({
              stream: false,
              messages: [{ role: MessageRole.User, content: prompt }],
            });
            return { response: response.content };
          },
        },
        [inputTokens, outputTokens, estimatedCost, latency]
      );

      const { evaluationRuns } = result[0];
      const tokenAndLatencyScores = evaluationRuns
        .filter((r) => r.name !== estimatedCost.name)
        .map((r) => r.result?.score);
      expect(tokenAndLatencyScores.every((s) => s !== null && s !== undefined)).toBe(true);
      expect(tokenAndLatencyScores.some((s) => typeof s === 'number' && s > 0)).toBe(true);

      // Only EIS models have prices, so other connectors legitimately score `unavailable`.
      const costResult = evaluationRuns.find((r) => r.name === estimatedCost.name)?.result;
      const isPriced = typeof costResult?.score === 'number' && costResult.score > 0;
      expect(isPriced || costResult?.label === 'unavailable').toBe(true);
    }
  );

  evaluate(
    'smoke tests: trace-based evaluators',
    async ({ executorClient, agentBuilderClient, evaluatorClient }) => {
      const connectorId = process.env.SMOKE_TEST_EVAL_CONNECTOR_ID;
      evaluate.skip(
        !connectorId,
        'Set SMOKE_TEST_EVAL_CONNECTOR_ID to run the trace-based evaluator smoke test'
      );

      const result = await executorClient.runExperiment(
        {
          datasets: [
            {
              name: 'smoke tests: trace-based evaluators',
              description:
                'Verifies trace-based groundedness and correctness evaluators via the evaluator API',
              examples: [
                {
                  input: { prompt: 'What is the current status of the payment service?' },
                  output: {
                    expected:
                      'The status of the payment service is unknown based on the available information.',
                  },
                },
              ],
            },
          ],
          task: async (example) => {
            const { prompt } = example.input! as { prompt: string };
            const response = await agentBuilderClient.converse({
              agentId: 'elastic-ai-agent',
              input: prompt,
            });
            if (!response.traceId) {
              throw new Error('Agent Builder response is missing traceId');
            }
            return { traceId: response.traceId };
          },
        },
        evaluatorClient.toEvaluators([
          { name: 'groundedness', kind: 'LLM', direction: 'maximize', connectorId: connectorId! },
          {
            name: 'correctness',
            kind: 'LLM',
            direction: 'maximize',
            connectorId: connectorId!,
            subScores: [
              { key: 'factuality', evaluatorName: 'Factuality' },
              { key: 'relevance', evaluatorName: 'Relevance' },
              { key: 'sequence_accuracy', evaluatorName: 'Sequence Accuracy' },
            ],
          },
        ])
      );

      expect(result[0].evaluationRuns.length).toBeGreaterThan(0);

      const groundednessRun = result[0].evaluationRuns.find((r) => r.name === 'groundedness');
      expect(groundednessRun?.result?.label).toBeDefined();

      const factualityRun = result[0].evaluationRuns.find((r) => r.name === 'Factuality');
      expect(factualityRun?.result?.label).toBeDefined();
    }
  );

  evaluate.describe('smoke tests: es-snapshot-loader', () => {
    let replayResult: LoadResult;

    evaluate.beforeAll(async ({ esClient, log }) => {
      replayResult = await replaySnapshot({
        esClient,
        log,
        repository: createGcsRepository({
          bucket: 'obs-ai-datasets',
          basePath: 'otel-demo/payment-service-failures',
        }),
        snapshotName: 'payment-service-failures',
        patterns: ['logs-*', 'metrics-*', 'traces-*'],
      });
    });

    evaluate('snapshot restoration loads data into data streams', async ({ executorClient }) => {
      const result = await executorClient.runExperiment(
        {
          datasets: [
            {
              name: 'smoke tests: es-snapshot-loader',
              description:
                'Verifies that @kbn/es-snapshot-loader can replay a GCS snapshot into data streams',
              examples: [{ input: { snapshotName: 'payment-service-failures' } }],
            },
          ],
          task: async () => ({
            success: replayResult.success,
            reindexedIndices: replayResult.reindexedIndices ?? [],
          }),
        },
        [
          {
            name: 'SnapshotRestored',
            kind: 'CODE' as const,
            direction: 'maximize',
            evaluate: async ({ output }) => {
              const { success, reindexedIndices } = output as {
                success: boolean;
                reindexedIndices: string[];
              };
              return { score: success && reindexedIndices.length > 0 ? 1 : 0 };
            },
          },
        ]
      );

      expect(result[0].evaluationRuns.length).toBeGreaterThan(0);
      const scores = result[0].evaluationRuns.map((r) => r.result?.score);
      expect(scores.every((s) => s === 1)).toBe(true);
    });

    evaluate.afterAll(async ({ esClient, log }) => {
      const indices = [...new Set(replayResult?.reindexedIndices ?? [])];
      await Promise.all(
        indices.map(async (index) => {
          try {
            await esClient.deleteByQuery({
              index,
              query: { match_all: {} },
              refresh: true,
            });
          } catch (error) {
            log.warning(`Cleanup failed for [${index}]`);
          }
        })
      );
    });
  });
});
