/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { expect } from '@playwright/test';
import { buildModelFromConnector, tags } from '@kbn/evals';
import { evaluate } from '../../src/evaluate';
import { loadOrcaDataset, resolveOrcaRun } from './orca_dataset';
import { orcaJudgeConnector } from './orca_judge';
import { createOrcaEvaluators } from './orca/evaluators';
import { addOrcaReport, assertOrcaReportsWritten } from './orca/report';
import { assertOrcaRubricsCover, loadOrcaRubrics } from './orca/rubrics';
import type { InvestigationTaskOutput } from './types';
import {
  loadStoredOrcaRuns,
  needsOrcaReport,
  resolveOrcaRegradeExperiment,
  selectOrcaRegradeExamples,
} from './orca/regrade';
import { assertScoresWithinQueryLimit } from './score_budget';

const experimentId = resolveOrcaRegradeExperiment();
const run = resolveOrcaRun();

evaluate.describe(
  'Nightshift investigations: orcabench re-grade',
  { tag: [...tags.serverless.observability.complete] },
  () => {
    evaluate.describe.configure({ retries: 0 });
    evaluate(
      "re-grades a stored ORCA experiment with ORCA's graders, without new investigations",
      async ({
        evalsClient,
        executorClient,
        connector,
        inferenceClient,
        evaluationConnector,
        concurrency: requestedConcurrency,
        repetitions,
        log,
      }) => {
        // Each stored run is graded once; a repetition would grade a second report under the same
        // investigation id.
        expect(repetitions, 'ORCA re-grades each stored run once').toBe(1);
        const stored = await loadStoredOrcaRuns(evalsClient, experimentId);
        const missingReports = [...stored.outputs.values()].filter(needsOrcaReport).length;
        // The new experiment records its scores under the connector's model, and that model writes
        // any missing report.md, so it must be the model that ran the investigations.
        expect(
          buildModelFromConnector(connector).id,
          `Re-grade ${experimentId} with the connector of the model that ran it`
        ).toBe(stored.taskModelId);
        // The pinned release, not the experiment's dataset, so earlier releases get orca_expected.
        const release = await loadOrcaDataset(evalsClient, run.release);
        // Score into the release itself (like an ORCA slice) so evals compare can pair by dataset.
        const examples = selectOrcaRegradeExamples(release, stored.outputs);
        const rubrics = await loadOrcaRubrics();
        assertOrcaRubricsCover(examples, rubrics);
        const judgeConnector = orcaJudgeConnector(evaluationConnector);
        const evaluators = createOrcaEvaluators(
          {
            inferenceClient: inferenceClient.bindTo({ connectorId: judgeConnector.id }),
            evaluationConnector: judgeConnector,
            log,
          },
          { rubrics }
        );
        assertScoresWithinQueryLimit({
          examples: examples.length,
          repetitions: 1,
          evaluators: evaluators.length,
        });
        const reportDeps = {
          inferenceClient: inferenceClient.bindTo({ connectorId: connector.id }),
          log,
        };
        const concurrency = Math.min(8, requestedConcurrency);
        evaluate.setTimeout(Math.ceil(examples.length / concurrency) * 10 * 60_000);
        const reportRuns: InvestigationTaskOutput[] = [];

        const [experiment] = await executorClient.runExperiment(
          {
            name: 'Nightshift ORCA re-grade',
            datasets: [release],
            trustUpstreamDataset: false,
            selectExample: ({ metadata }) => stored.outputs.has(metadata.case_id),
            concurrency,
            metadata: {
              regraded_experiment: experimentId,
              dataset_release: run.release.name,
              dataset_sha256: run.release.sha256,
            },
            task: async (example) => {
              const output = stored.outputs.get(example.metadata.case_id);
              if (!output) throw new Error(`No stored run for ${example.metadata.case_id}`);
              // A run graded before the report step existed gets its report.md now.
              if (!needsOrcaReport(output)) return output;
              const withReport = await addOrcaReport(reportDeps, { ...output });
              reportRuns.push(withReport);
              return withReport;
            },
          },
          evaluators
        );

        await expect
          .poll(async () => (await evalsClient.getExperimentScores(experiment.id)).length, {
            timeout: 60_000,
          })
          .toBe(examples.length * evaluators.length);
        assertOrcaReportsWritten(reportRuns);
        const reportsWritten = reportRuns.filter(
          ({ orca_report_md: report }) => report !== undefined
        ).length;
        log.info(
          `Re-graded ${examples.length} runs of ${experimentId} as ${experiment.id}; wrote ${reportsWritten} of ${missingReports} missing report.md`
        );
      }
    );
  }
);
