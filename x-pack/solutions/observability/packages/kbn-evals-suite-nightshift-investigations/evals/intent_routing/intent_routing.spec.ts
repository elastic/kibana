/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@playwright/test';
import { selectEvaluators, tags } from '@kbn/evals';
import { evaluate } from '../../src/evaluate';
import { readIntentRoutingDataset, readStrategyVariants } from './datasets';
import type { VariantSummary } from './evaluators';
import { intentRoutingEvaluators, summarizeVariant } from './evaluators';
import { runIntentRouting, waitForVectorExamples } from './task';
import type { IntentRoutingExample, IntentRoutingTaskOutput } from './types';

const suiteTags = [...tags.stateful.classic, ...tags.serverless.observability.complete];

/**
 * Classifies labeled Slack mentions through the intent router's classify route once per strategy
 * variant (each decider alone, and vector then llm), and scores accuracy, investigation precision
 * and recall, which stage decided, latency and chat-model cost. The comparison sets the default
 * strategy order and thresholds.
 *
 * Run the held-out split to report and `NIGHTSHIFT_INTENT_ROUTING_SPLIT=train` to tune. The LLM
 * decider uses the project's connector, so models can be compared across projects.
 */
evaluate.describe('Nightshift Slack intent router', { tag: suiteTags }, () => {
  evaluate.describe.configure({ retries: 0 });

  evaluate(
    'routes mentions to ask or investigate',
    async ({ executorClient, fetch, connector, log, concurrency, repetitions }) => {
      const dataset = readIntentRoutingDataset();
      const expectedByCase = new Map(
        dataset.examples.map(({ metadata, output }) => [metadata?.case_id, output?.intent])
      );
      const summaries: VariantSummary[] = [];
      const failures: Array<{ strategies: string; caseId: string; error: string }> = [];
      const variants = readStrategyVariants();
      if (variants.some((strategies) => strategies.includes('vector'))) {
        await waitForVectorExamples({ fetch });
      }

      for (const strategies of variants) {
        const [experiment] = await executorClient.runExperiment(
          {
            name: `Nightshift intent routing (${strategies.join('+')})`,
            datasets: [dataset],
            concurrency,
            metadata: { concurrency, strategies: strategies.join(',') },
            task: (example) =>
              runIntentRouting({
                fetch,
                example: example as IntentRoutingExample,
                strategies,
                connectorId: connector.id,
              }),
          },
          selectEvaluators(intentRoutingEvaluators)
        );

        const runs = Object.values(experiment.runs);
        expect(runs).toHaveLength(dataset.examples.length * repetitions);
        const outputs = runs.map(({ output }) => output as IntentRoutingTaskOutput);
        summaries.push(
          summarizeVariant(
            strategies,
            outputs.map((output) => ({ output, expected: expectedByCase.get(output.case_id) }))
          )
        );
        for (const { case_id: caseId, error } of outputs) {
          if (error) failures.push({ strategies: strategies.join('+'), caseId, error });
        }
      }

      for (const summary of summaries) {
        log.info(JSON.stringify(summary));
      }
      // Scores grade the routing; a failed route call means the run itself is broken.
      expect(failures).toEqual([]);
    }
  );
});
