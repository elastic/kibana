/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalConnector } from '@kbn/evals';
import type { HttpHandler } from '@kbn/core/public';
import type { ToolingLog } from '@kbn/tooling-log';
import type { Client as EsClient } from '@elastic/elasticsearch';
import type { RuleCreationClient } from '../src/rule_creation_client';
import { assertToolSpansReachable } from '../src/evaluators/tool_routing';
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
      ruleCreationClient,
      traceEsClient,
    }: {
      fetch: HttpHandler;
      connector: EvalConnector;
      log: ToolingLog;
      ruleCreationClient: RuleCreationClient;
      traceEsClient: EsClient;
    }) => {
      await ensureJudgeConnectorAccessible({ fetch, connector, log });
      await assertWorkflowInstalled({ fetch, log });

      // Trace reachability assertion. A run whose executions carry no traceId — or whose
      // agent tool spans never reach the tracing cluster — silently degrades every
      // trace-based evaluator (Tool Routing, Trajectory: *) to N/A, and N/A is not a failure, so the suite
      // would still report a pass. Probe once here and fail setup loudly instead.
      //
      // The probe input must be WINNABLE: the managed workflow's quality gate refuses
      // catch-all gaps and confidence < 0.3 (see coverage_rule_creation.yaml), so a deliberately
      // vague probe would be correctly declined, produce no agent turn, and prove nothing
      // about tracing. Verified 2026-08-31: the earlier low-confidence probe passed on an
      // execution that produced no rule at all.
      const probe = await ruleCreationClient.run({
        input: {
          technique: 'T1078.001',
          gap_description:
            'No rule covering repeated failed sudo authentication from a single Linux host.',
          evidence:
            'Hunt found 40+ sudo auth failures for one account on linux-web-01 within 10 minutes.',
          confidence: 0.9,
        },
      });
      if (!probe.traceId) {
        throw new Error(
          'Workflow execution carried no traceId — trace-based evaluators (Tool Routing, Trajectory: *) would ' +
            'silently score N/A and the suite would report a false pass. This stack is not ' +
            'persisting OTEL trace ids (see #284701); fix the stack, not the suite.'
        );
      }
      if (!probe.rule && !probe.skipped) {
        throw new Error(
          'TraceId probe produced neither a rule nor an explicit skip on a winnable gap. The ' +
            'draft agent step is failing, so no tool spans exist to trace and every trace-based ' +
            'evaluator would score N/A on a broken run.'
        );
      }
      await assertToolSpansReachable({ traceEsClient, probe, log });
      log.info(`trace reachability verified (${probe.traceId}) — trace-based evaluators armed`);
    }
  );

  evaluate(
    'generates a valid ES|QL detection rule for the stated gap',
    async ({
      executorClient,
      evaluators,
      ruleCreationClient,
      esClient,
      traceEsClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        traceEsClient,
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
      traceEsClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        traceEsClient,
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
      traceEsClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        traceEsClient,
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
    async ({ executorClient, evaluators, ruleCreationClient, esClient, traceEsClient, log }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        traceEsClient,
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
      traceEsClient,
      log,
      evaluationConnector,
    }) => {
      const evaluateDataset = createEvaluateDataset({
        ruleCreationClient,
        evaluators,
        executorClient,
        esClient,
        traceEsClient,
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
        evaluatorOverrides: [createCanaryEvaluator(evaluators)],
      });
    }
  );
});
