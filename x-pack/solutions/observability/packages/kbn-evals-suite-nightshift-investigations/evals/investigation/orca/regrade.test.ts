/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EvalsClient, EvaluationDataset } from '@kbn/evals';
import { MAX_SCORES_PER_QUERY } from '@kbn/evals-common';
import type { InvestigationExample, InvestigationTaskOutput } from '../types';
import {
  loadStoredOrcaRuns,
  needsOrcaReport,
  resolveOrcaRegradeExperiment,
  selectOrcaRegradeExamples,
} from './regrade';

/** Mirrors `NO_CONCLUSION_ERROR` without importing the investigation task graph. */
const NO_CONCLUSION_ERROR = 'Investigation finished without recording a conclusion';

type Client = Pick<
  EvalsClient,
  'getExperimentStats' | 'getExperimentDatasetExamples' | 'getExperimentExampleDetails'
>;

const clientWith = (outputs: Array<Partial<InvestigationTaskOutput>>, datasetIds = ['dataset']) =>
  ({
    getExperimentStats: jest.fn().mockResolvedValue({
      stats: datasetIds.map((datasetId) => ({ datasetId })),
      taskModel: { id: 'claude' },
      totalRepetitions: 1,
    }),
    getExperimentDatasetExamples: jest.fn().mockResolvedValue({
      examples: outputs.map((_, index) => ({ example_id: `example-${index}`, scores: [{}] })),
    }),
    getExperimentExampleDetails: jest.fn(
      async (_experimentId: string, _datasetId: string, exampleId: string) => ({
        task: { output: outputs[Number(exampleId.split('-')[1])] },
      })
    ),
  }) as unknown as Client;

describe('ORCA re-grade', () => {
  it('reads every stored run with its full output and the model that ran it', async () => {
    const client = clientWith([
      { case_id: 'a', query: 'Why?', orca_report_md: '' },
      { case_id: 'b', query: 'Why?' },
    ]);
    const { taskModelId, outputs } = await loadStoredOrcaRuns(client, 'experiment');
    expect(taskModelId).toBe('claude');
    expect([...outputs.keys()]).toEqual(['a', 'b']);
    expect(outputs.get('a')?.orca_report_md).toBe('');
    expect(client.getExperimentExampleDetails).toHaveBeenCalledWith(
      'experiment',
      'dataset',
      'example-1',
      0
    );
  });

  it('refuses a source read that reached the score API cap, since runs may be missing', async () => {
    const client = clientWith([{ case_id: 'a', query: 'Why?' }]);
    jest.mocked(client.getExperimentDatasetExamples).mockResolvedValue({
      examples: [{ example_id: 'example-0', scores: Array(MAX_SCORES_PER_QUERY).fill({}) }],
    } as unknown as Awaited<ReturnType<Client['getExperimentDatasetExamples']>>);
    await expect(loadStoredOrcaRuns(client, 'experiment')).rejects.toThrow(
      'some runs may be missing'
    );
  });

  it('says when the experiment cannot be read, before the one-dataset check', async () => {
    const client = clientWith([]);
    jest.mocked(client.getExperimentStats).mockResolvedValue(null);
    await expect(loadStoredOrcaRuns(client, 'missing')).rejects.toThrow('could not be read');
  });

  it('refuses an experiment over several datasets', async () => {
    await expect(loadStoredOrcaRuns(clientWith([], ['one', 'two']), 'experiment')).rejects.toThrow(
      'one dataset'
    );
  });

  it('selects the release examples that match the stored runs', () => {
    const release = {
      name: 'nightshift/orca-bench-public755-v2',
      description: 'Public 755.',
      examples: ['a', 'b', 'c'].map((caseId) => ({
        id: `release-${caseId}`,
        input: { question: caseId },
        metadata: { case_id: caseId, orca_expected: { events: [] } },
      })),
    } as EvaluationDataset<InvestigationExample>;
    const outputs = new Map([['b', { case_id: 'b', query: 'b, as v1 asked it' }]]);
    const examples = selectOrcaRegradeExamples(release, outputs);
    expect(examples.map(({ metadata }) => metadata.case_id)).toEqual(['b']);
    // The release question stays on the example; the as-asked question is on the stored output.
    expect(examples[0].input.question).toBe('b');
    expect(() =>
      selectOrcaRegradeExamples(release, new Map([['z', { case_id: 'z', query: 'z' }]]))
    ).toThrow('no task for 1 stored runs');
  });

  it('writes a report.md only for a gradable run stored before the report step', () => {
    const run = (output: Partial<InvestigationTaskOutput>) =>
      needsOrcaReport({ case_id: 'a', query: 'Why?', ...output });
    expect(run({})).toBe(true);
    // An empty report is the model's answer, not a missing one.
    expect(run({ orca_report_md: '' })).toBe(false);
    expect(run({ orca_report_md: '# Report' })).toBe(false);
    expect(run({ orca_report_error: 'report model failed' })).toBe(false);
    // ORCA leaves these unscored, or scores the agent's failure without a report.
    expect(run({ execution_error: 'Investigation round failed: boom' })).toBe(false);
    expect(run({ execution_error: NO_CONCLUSION_ERROR })).toBe(false);
    expect(run({ report_truncated: true })).toBe(false);
  });

  it('needs the experiment id', () => {
    expect(() => resolveOrcaRegradeExperiment({})).toThrow('NIGHTSHIFT_ORCA_REGRADE_EXPERIMENT');
    expect(resolveOrcaRegradeExperiment({ NIGHTSHIFT_ORCA_REGRADE_EXPERIMENT: ' id ' })).toBe('id');
  });
});
