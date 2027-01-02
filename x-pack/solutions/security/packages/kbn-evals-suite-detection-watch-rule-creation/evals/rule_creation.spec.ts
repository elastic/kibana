/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from '@kbn/evals';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import { evaluate, tags } from '../src/evaluate';
import { createEvaluateDataset, createNoDraftEvaluator } from '../src/evaluators/dataset_evaluator';
import { createCanaryEvaluator } from '../src/evaluators/canary_evaluator';
import { assertWorkflowInstalled, ensureJudgeConnectorAccessible } from '../src/workflow_fixture';
import { goldenDataset } from '../datasets/golden';
import { hardCases } from '../datasets/hard_cases';
import { canaryDataset } from '../datasets/canary';
import { huntGaps } from '../datasets/hunt_gaps';
import { noDataGaps } from '../datasets/no_data';

evaluate.describe('Rule Creation Worker', { tag: tags.serverless.security.complete }, () => {
  evaluate.beforeAll(
    async ({
      fetch,
      connector,
      log,
    }: {
      fetch: HttpHandler;
      connector: EvalConnector;
      log: ToolingLog;
    }) => {
      await ensureJudgeConnectorAccessible({ fetch, connector, log });
      await assertWorkflowInstalled({ fetch, log });
    }
  );

  evaluate(
    'generates a valid ES|QL detection rule for the stated gap',
    async ({
      executorClient,
      evaluators,
      ruleCreationClient,
      esClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        log,
        // Judge provenance: stamped into every Gap Addressed score document so a
        // self-judging model (judge connector == subject connector) is visible
        // in the data, not inferred later.
        judgeProvenance: {
          judgeConnectorId: evaluationConnector.id,
          judgeConnectorName: evaluationConnector.name,
        },
      });

      await evaluateDataset({
        dataset: {
          name: 'detection-watch-rule-creation: golden',
          description:
            'Evaluates the Rule Creation Worker against known detection gaps with ground-truth MITRE mappings',
          examples: goldenDataset,
        },
      });
    }
  );

  evaluate(
    'handles complex and multi-technique detection gaps',
    async ({
      executorClient,
      evaluators,
      ruleCreationClient,
      esClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        log,
        // Judge provenance: stamped into every Gap Addressed score document so a
        // self-judging model (judge connector == subject connector) is visible
        // in the data, not inferred later.
        judgeProvenance: {
          judgeConnectorId: evaluationConnector.id,
          judgeConnectorName: evaluationConnector.name,
        },
      });

      await evaluateDataset({
        dataset: {
          name: 'detection-watch-rule-creation: hard-cases',
          description:
            'Complex gaps: supply chain, cloud log tampering, and container administration. ' +
            'Adapted from kbn-evals-suite-security-ai-rules complex_pairs.',
          examples: hardCases,
        },
      });
    }
  );

  evaluate(
    'drafts a rule for gaps in the shape Hunt writes them',
    async ({
      executorClient,
      evaluators,
      ruleCreationClient,
      esClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        log,
        judgeProvenance: {
          judgeConnectorId: evaluationConnector.id,
          judgeConnectorName: evaluationConnector.name,
        },
      });

      await evaluateDataset({
        dataset: {
          name: 'detection-watch-rule-creation: hunt gaps',
          description:
            "Gaps as the coverage review passes them, with Hunt's content as evidence and Hunt's " +
            'validated_esql and data_sources on the example.',
          examples: huntGaps,
        },
      });
    }
  );

  evaluate(
    'ends with no draft when the stack has no data for the product',
    async ({ executorClient, evaluators, ruleCreationClient, esClient, log }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        log,
      });

      await evaluateDataset({
        dataset: {
          name: 'detection-watch-rule-creation: no data',
          description:
            'Gaps for products the stack has no data for. A draft on an empty index can never ' +
            'fire, so No Draft scores 1 when the workflow ends without one.',
          examples: noDataGaps,
        },
        evaluatorOverrides: [createNoDraftEvaluator()],
      });
    }
  );

  evaluate(
    'quality gate trips on a deliberately vague gap (canary)',
    async ({
      executorClient,
      evaluators,
      ruleCreationClient,
      esClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        log,
        // Judge provenance: stamped into every Gap Addressed score document so a
        // self-judging model (judge connector == subject connector) is visible
        // in the data, not inferred later.
        judgeProvenance: {
          judgeConnectorId: evaluationConnector.id,
          judgeConnectorName: evaluationConnector.name,
        },
      });

      await evaluateDataset({
        dataset: {
          name: 'detection-watch-rule-creation: canary',
          description:
            'Deliberately unwinnable input scored with an inverted expectation: 1 means the ' +
            'quality gate correctly penalized it, 0 means the gate stopped discriminating.',
          examples: canaryDataset,
        },
        evaluatorOverrides: [createCanaryEvaluator(evaluators, esClient)],
      });
    }
  );
});
