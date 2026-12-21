/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Fs from 'fs';
import Path from 'path';
import { expect } from '@playwright/test';
import { evaluate, getInferenceEndpointId, tags } from '@kbn/evals';
import type { InferenceConnector } from '@kbn/inference-common';
import { matchValidationDataset } from '../../datasets/match_validation';
import { gatesCapabilityRows } from '../../src/evaluators/reference_models';
import {
  checkMatchBars,
  MATCH_BAR_MODEL,
  MATCH_BAR_RUNS_PER_CASE,
  renderMatchBars,
} from '../../src/match_validation/bars';
import { createMatchEvaluators } from '../../src/match_validation/evaluators';
import { runMatchValidation } from '../../src/match_validation/run_match_validation';
import {
  renderMatchMarkdown,
  scoreCase,
  summarizeMatchRuns,
} from '../../src/match_validation/score';
import type {
  MatchValidationExample,
  MatchValidationOutput,
} from '../../src/match_validation/types';

// Runs the shipped Behavior Hunt match validator and outcome rules on labeled matches. The bars
// assert only on GPT-6 Sol, five runs per case, on the built-in dataset. Their baselines are the
// match validator experiment's GPT-6 Sol run of 2026-12-14 (rows only, five runs per case), and
// each bar prints its own. Any other model, run count or dataset file reports the bars instead.

const RUNS_PER_CASE = Number(process.env.HUNT_MATCH_VALIDATOR_RUNS) || MATCH_BAR_RUNS_PER_CASE;
const OUT_DIR = process.env.HUNT_MATCH_VALIDATOR_OUT;
const DATASET_FILE = process.env.HUNT_MATCH_VALIDATOR_DATASET;

const dataset: MatchValidationExample[] = DATASET_FILE
  ? JSON.parse(Fs.readFileSync(DATASET_FILE, 'utf8'))
  : matchValidationDataset;

const examples: MatchValidationExample[] = dataset.map((example) => ({
  ...example,
  // The executor forwards `metadata` to the task and the evaluators, not `id`.
  metadata: { ...example.metadata, case_id: example.id },
}));
const exampleById = new Map(examples.map((example) => [example.id, example]));

evaluate.describe('Hunt match validation', { tag: tags.serverless.security.complete }, () => {
  evaluate(
    'validates Behavior Hunt matches',
    async ({ inferenceClient, executorClient, connector, log }) => {
      const connectorId = getInferenceEndpointId(connector) ?? connector.id;
      const inferenceConnector: InferenceConnector | undefined = (
        await inferenceClient.listConnectors()
      ).find((candidate) => candidate.connectorId === connectorId);
      if (!inferenceConnector) {
        throw new Error(`Connector ${connectorId} is not available to the inference plugin`);
      }

      const outputs: MatchValidationOutput[] = [];
      await executorClient.runExperiment(
        {
          name: 'hunt-match-validation',
          datasets: [
            {
              name: 'hunt-match-validation',
              description: `Behavior Hunt match validation, ${RUNS_PER_CASE} runs per case`,
              examples,
            },
          ],
          concurrency: 2,
          task: async ({ metadata }) => {
            const example = exampleById.get(String(metadata.case_id));
            if (!example) throw new Error(`Unknown case ${String(metadata.case_id)}`);
            const output = await runMatchValidation({
              example,
              runs: RUNS_PER_CASE,
              connector: inferenceConnector,
              inferenceClient,
            });
            outputs.push(output);
            return output;
          },
        },
        createMatchEvaluators()
      );

      const scores = outputs.map((output) => {
        const example = exampleById.get(output.case_id);
        if (!example) throw new Error(`Unknown case ${output.case_id}`);
        return scoreCase(example, output);
      });
      const markdown = renderMatchMarkdown(summarizeMatchRuns(scores, outputs), scores);
      const bars = checkMatchBars(examples, scores);
      const barsMarkdown = renderMatchBars(bars);
      log.info(`Match validation, model ${connectorId}:\n${markdown}\n\n${barsMarkdown}`);

      if (OUT_DIR) {
        Fs.mkdirSync(OUT_DIR, { recursive: true });
        Fs.writeFileSync(
          Path.join(OUT_DIR, 'match_validation.json'),
          JSON.stringify({ model: connectorId, scores, bars, outputs }, null, 2)
        );
        Fs.writeFileSync(
          Path.join(OUT_DIR, 'match_validation.md'),
          `${markdown}\n\n${barsMarkdown}\n`
        );
      }

      const asserted =
        gatesCapabilityRows(connector, [MATCH_BAR_MODEL]) &&
        !DATASET_FILE &&
        RUNS_PER_CASE === MATCH_BAR_RUNS_PER_CASE;
      if (!asserted) {
        log.info(
          `Bars reported, not asserted: they hold for ${MATCH_BAR_MODEL} at ${MATCH_BAR_RUNS_PER_CASE} runs per case on the built-in dataset.`
        );
        return;
      }
      expect(
        bars
          .filter(({ pass }) => !pass)
          .map(({ name, observed, runs, bound }) => `${name}: ${observed} of ${runs}, ${bound}`)
      ).toEqual([]);
    }
  );
});
