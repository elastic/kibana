/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * Drives the decision spec's own test body, so the path from the seeder to the judge is the one
 * a run takes. Only the stack (Kibana, Elasticsearch, the workflow) and the model are faked.
 */

import { runRuleTuningWorkflow } from './workflow_task';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Doc = Record<string, any>;

const mockTests = new Map<string, (fixtures: Doc) => Promise<void>>();

jest.mock('./evaluate', () => ({
  evaluate: Object.assign(
    (name: string, body: (fixtures: Doc) => Promise<void>) => mockTests.set(name, body),
    { describe: (_name: string, _options: unknown, body: () => void) => body(), beforeAll() {} }
  ),
}));
jest.mock('@kbn/scout', () => ({ tags: { serverless: { security: { complete: [], ease: [] } } } }));
jest.mock('@kbn/scout/api', () => ({ expect: jest.fn() }));
jest.mock('@kbn/evals', () => ({
  selectEvaluators: (evaluators: Array<{ name: string }>) =>
    evaluators.filter(({ name }) => name === 'TuningQuality'),
}));
jest.mock('./workflow_task', () => ({
  ...jest.requireActual('./workflow_task'),
  runRuleTuningWorkflow: jest.fn(),
  cancelExecutions: jest.fn(),
}));

/** Runs every task before any judging, the hardest order for matching evidence to a run. */
const runDecisionSpec = async (fixtureIds: string[], repetitions = 1) => {
  const indexed: Doc[][] = [];
  const names: string[] = [];
  const judged: Doc[] = [];
  let runs = 0;

  jest.mocked(runRuleTuningWorkflow).mockImplementation(async () => {
    jest.advanceTimersByTime(5 * 60 * 1000);
    return {
      executionId: `review-${++runs}`,
      executionStatus: 'completed',
      change_type: 'manual',
      summary: 's',
    } as never;
  });

  const fetch = jest.fn(async (_path: string, options?: Doc) => {
    if (options?.method !== 'POST') return {};
    names.push(JSON.parse(options.body).name);
    return { id: `rule-${names.length}`, revision: 1 };
  });
  const esClient = {
    bulk: async ({ operations }: { operations: Doc[] }) => {
      indexed.push(operations.filter((op) => 'kibana.alert.rule.uuid' in op));
      return { errors: false, items: [] };
    },
    deleteByQuery: async () => ({}),
  };
  const executorClient = {
    runExperiment: async (
      { datasets, task }: Doc,
      [judge]: Array<{ evaluate: (args: Doc) => Promise<unknown> }>
    ) => {
      const examples = datasets[0].examples.filter((e: Doc) => fixtureIds.includes(e.id));
      const outputs: Doc[] = [];
      for (let repetition = 0; repetition < repetitions; repetition++) {
        for (const example of examples) {
          outputs.push({ example, output: await task(example) });
        }
      }
      jest.advanceTimersByTime(60 * 60 * 1000);
      for (const { example, output } of outputs) {
        await judge.evaluate({ input: example.input, output });
      }
    },
  };

  await mockTests.get('proposes the golden tuning path for each seeded FP cluster')!({
    executorClient,
    evaluators: {
      criteria: () => ({
        name: 'criteria',
        evaluate: async ({ input }: Doc) => {
          judged.push(input);
          return { score: 1 };
        },
      }),
    },
    fetch,
    esClient,
    log: { info: jest.fn(), warning: jest.fn() },
  });
  return { indexed, names, judged };
};

describe('the evidence the judge grades a run against', () => {
  beforeAll(() => {
    jest.useFakeTimers({ now: new Date('2030-01-01T00:00:00.000Z') });
    require('../evals/rule_tuning_decision.spec');
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  it.each(['fp-host-exception', 'fp-threshold-bruteforce-burst', 'fp-manual-newterms-dns'])(
    '%s: carries the times, rule name and reason of the indexed alerts',
    async (id) => {
      const { indexed, names, judged } = await runDecisionSpec([id]);

      expect(judged).toHaveLength(1);
      // The whole documents: `@timestamp`, event times, reason and rule name included.
      expect(judged[0].alerts).toEqual(indexed[0]);
      expect(judged[0].rule.name).toBe(names[0]);
      expect(JSON.stringify(judged[0])).not.toContain(id);
    }
  );

  it('keeps each repetition of a fixture its own evidence', async () => {
    const { indexed, names, judged } = await runDecisionSpec(['fp-threshold-auditflood'], 2);

    expect(names[0]).not.toBe(names[1]);
    expect(judged.map(({ alerts }) => alerts)).toEqual(indexed);
    expect(judged.map(({ rule }) => rule.name)).toEqual(names);
  });
});
