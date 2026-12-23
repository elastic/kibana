/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EsClient } from '@kbn/scout';
import type { RuleCreationExample } from '../../datasets/golden';
import type { RuleCreationResult } from '../rule_creation_client';
import { draftRuleSchema } from '../types';
import {
  createEvaluateDataset,
  type RuleEvaluator,
  createCostEvaluator,
  createFieldCoverageEvaluator,
  createIgnoresBenignEvaluator,
  createNoDraftEvaluator,
  createUsageEvaluators,
  toBenignQuery,
  createIntervalFormatEvaluator,
  createLookbackGapEvaluator,
  createMitreAccuracyEvaluator,
  createQueryExecutabilityEvaluator,
  createQuerySyntaxValidityEvaluator,
  createRiskScoreValidityEvaluator,
  createRuleTypeLanguageEvaluator,
  createSeverityValidityEvaluator,
} from './dataset_evaluator';

// `expected` in EvaluatorParams is TExample['output'], i.e. RuleCreationExample['output'],
// not the full example — see EvaluatorParams<TExample> in @kbn/evals/src/types.ts.
const makeArgs = (
  rule: RuleCreationResult['rule'],
  expectedOutput: Partial<RuleCreationExample['output']> = {}
) => ({
  input: { technique: 'T1078', gap_description: '', evidence: '', confidence: 0.5 },
  output: { rule, pendingApproval: false, traceId: undefined } as RuleCreationResult,
  expected: { mitreIds: ['T1078'], language: 'esql' as const, ...expectedOutput },
  metadata: null,
});

const makeRule = (overrides: Record<string, unknown> = {}) => ({
  name: 'Test Rule',
  description: 'A test rule',
  query: 'FROM logs-endpoint.events.process-* | WHERE event.type == "start"',
  language: 'esql' as const,
  type: 'esql' as const,
  severity: 'high' as const,
  tags: ['test'],
  risk_score: 50,
  interval: '5m',
  from: 'now-10m',
  threat: [{ technique: [{ id: 'T1078', subtechnique: [] }] }],
  ...overrides,
});

const noRule = makeArgs(undefined);

// Invalid values must survive schema parsing so evaluators can score them 0 —
// a strict schema would fail the parse and turn every evaluator into N/A.
describe('draftRuleSchema', () => {
  it('parses a rule with invalid enum-like values instead of rejecting it', () => {
    const parsed = draftRuleSchema.safeParse(
      makeRule({ severity: 'urgent', type: 'query', language: 'kql', risk_score: '50' })
    );
    expect(parsed.success).toBe(true);
  });

  it('invalid values that survive parsing score 0 in their evaluators', async () => {
    const parsed = draftRuleSchema.parse(
      makeRule({ severity: 'urgent', type: 'query', risk_score: '50' })
    );
    const args = makeArgs(parsed as RuleCreationResult['rule']);
    expect((await createSeverityValidityEvaluator().evaluate(args)).score).toBe(0);
    expect((await createRuleTypeLanguageEvaluator().evaluate(args)).score).toBe(0);
    expect((await createRiskScoreValidityEvaluator().evaluate(args)).score).toBe(0);
  });
});

describe('createQuerySyntaxValidityEvaluator', () => {
  const evaluator = createQuerySyntaxValidityEvaluator();

  it('returns N/A when no rule', async () => {
    const result = await evaluator.evaluate(noRule);
    expect(result.label).toBe('N/A');
  });

  it('scores 1 for valid query with specific FROM', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(1);
  });

  it('scores 0 for FROM *', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule({ query: 'FROM * | LIMIT 10' })));
    expect(result.score).toBe(0);
  });
});

describe('createRuleTypeLanguageEvaluator', () => {
  const evaluator = createRuleTypeLanguageEvaluator();

  it('scores 1 when type and language are both esql', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(1);
  });

  it('scores 0 when type is wrong', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule({ type: 'query' })));
    expect(result.score).toBe(0);
  });
});

describe('createMitreAccuracyEvaluator', () => {
  const evaluator = createMitreAccuracyEvaluator();

  it('scores 1 for exact technique match', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(1);
  });

  it('does not penalise optional techniques when present', async () => {
    const result = await evaluator.evaluate(
      makeArgs(
        makeRule({
          threat: [{ technique: [{ id: 'T1078', subtechnique: [{ id: 'T1078.001' }] }] }],
        }),
        { mitreIds: ['T1078'], optionalMitreIds: ['T1078.001'] }
      )
    );
    expect(result.score).toBe(1);
  });

  it('does not penalise optional techniques when absent', async () => {
    const result = await evaluator.evaluate(
      makeArgs(makeRule(), { mitreIds: ['T1078'], optionalMitreIds: ['T1078.001'] })
    );
    expect(result.score).toBe(1);
  });

  it('penalises extra non-optional techniques (precision drop)', async () => {
    const result = await evaluator.evaluate(
      makeArgs(
        makeRule({
          threat: [
            {
              technique: [
                { id: 'T1078', subtechnique: [] },
                { id: 'T1059', subtechnique: [] },
              ],
            },
          ],
        }),
        { mitreIds: ['T1078'] }
      )
    );
    expect(result.score).toBeLessThan(1);
  });
});

describe('createSeverityValidityEvaluator', () => {
  const evaluator = createSeverityValidityEvaluator();

  it('scores 1 for valid severity', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule()))).score).toBe(1);
  });

  it('scores 0 for invalid severity', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule({ severity: 'urgent' })))).score).toBe(0);
  });
});

describe('createRiskScoreValidityEvaluator', () => {
  const evaluator = createRiskScoreValidityEvaluator();

  it('scores 1 for valid risk score', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule()))).score).toBe(1);
  });

  it('scores 0 for out-of-range score', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule({ risk_score: 150 })))).score).toBe(0);
  });
});

describe('createIntervalFormatEvaluator', () => {
  const evaluator = createIntervalFormatEvaluator();

  it('scores 1 for valid interval', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule({ interval: '5m' })))).score).toBe(1);
  });

  it('scores 0 for missing unit', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule({ interval: '5' })))).score).toBe(0);
  });
});

describe('createLookbackGapEvaluator', () => {
  const evaluator = createLookbackGapEvaluator();

  it('scores 1 when from covers the full interval', async () => {
    const result = await evaluator.evaluate(
      makeArgs(makeRule({ from: 'now-10m', interval: '5m' }))
    );
    expect(result.score).toBe(1);
  });

  it('scores 0 when from is more recent than interval (gap exists)', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule({ from: 'now-3m', interval: '5m' })));
    expect(result.score).toBe(0);
  });
});

describe('createFieldCoverageEvaluator', () => {
  const evaluator = createFieldCoverageEvaluator();

  it('scores 1 when all required fields are present', async () => {
    expect((await evaluator.evaluate(makeArgs(makeRule()))).score).toBe(1);
  });

  it('scores below 1 when fields are missing', async () => {
    const result = await evaluator.evaluate(makeArgs(makeRule({ name: '', description: '' })));
    expect(result.score).toBeLessThan(1);
  });
});

describe('createQueryExecutabilityEvaluator', () => {
  const makeEsClient = (response: { values?: unknown[][] } | { error: Error }): EsClient => {
    const mock = {
      esql: {
        query: jest
          .fn()
          .mockImplementation(() =>
            'error' in response ? Promise.reject(response.error) : Promise.resolve(response)
          ),
      },
    };
    return mock as unknown as EsClient;
  };

  it('returns N/A when no rule', async () => {
    const evaluator = createQueryExecutabilityEvaluator(makeEsClient({ values: [] }));
    const result = await evaluator.evaluate(noRule);
    expect(result.label).toBe('N/A');
  });

  it('scores 1 when query executes successfully', async () => {
    const evaluator = createQueryExecutabilityEvaluator(makeEsClient({ values: [[1]] }));
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(1);
    expect(result.metadata).toMatchObject({ rowCount: 1 });
  });

  it('scores 0 when ES throws (hallucinated field)', async () => {
    const evaluator = createQueryExecutabilityEvaluator(
      makeEsClient({ error: new Error('Unknown column [fake.field]') })
    );
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(0);
    expect(result.metadata).toMatchObject({ error: 'Unknown column [fake.field]' });
  });

  it('scores 1 for 0 rows (query ran, just no matching data)', async () => {
    const evaluator = createQueryExecutabilityEvaluator(makeEsClient({ values: [] }));
    const result = await evaluator.evaluate(makeArgs(makeRule()));
    expect(result.score).toBe(1);
    expect(result.metadata).toMatchObject({ rowCount: 0 });
  });
});

describe('usage evaluators', () => {
  const SOL = '.openai-gpt-6-sol-chat_completion';
  const withUsage = (output: Partial<RuleCreationResult>) => ({
    ...noRule,
    output: { ...noRule.output, ...output } as RuleCreationResult,
  });

  it('reports tokens and calls even when no rule came out', async () => {
    const args = withUsage({
      connectorId: SOL,
      skipped: true,
      usage: { inputTokens: 100, outputTokens: 10, cachedTokens: 40, modelCalls: 3 },
    });
    const scores = await Promise.all(createUsageEvaluators().map((e) => e.evaluate(args)));
    expect(scores.map(({ score }) => score)).toEqual([
      100,
      10,
      40,
      null,
      3,
      (60 * 3 + 40 * 0.3 + 10 * 14) / 1_000_000,
    ]);
    expect(scores[0].metadata).toEqual({ model: SOL });
  });

  it('scores no cost for a model without a price', async () => {
    const result = await createCostEvaluator().evaluate(
      withUsage({ connectorId: '.unknown', usage: { inputTokens: 1, outputTokens: 1 } })
    );
    expect(result.score).toBeNull();
  });
});

describe('No Draft', () => {
  const run = (output: Partial<RuleCreationResult>) =>
    createNoDraftEvaluator().evaluate({
      ...noRule,
      output: { ...noRule.output, ...output } as RuleCreationResult,
    });

  it('scores 1 when the workflow ended without a reviewable draft', async () => {
    expect(
      (await run({ connectorId: 'm', draftReady: false, rejectionCode: 'NO_DATA' })).score
    ).toBe(1);
  });

  it('scores 0 when it drafted a rule anyway', async () => {
    expect((await run({ connectorId: 'm', draftReady: true })).score).toBe(0);
  });

  it('is N/A when the draft never ran', async () => {
    expect((await run({})).score).toBeNull();
  });
});

describe('Ignores Benign Events', () => {
  it('narrows the source to benign events right after FROM', () => {
    expect(
      toBenignQuery('// Rule name: x\nFROM logs-* METADATA _id | WHERE a == "b|c" | LIMIT 5')
    ).toBe('FROM logs-* METADATA _id | WHERE tags == "eval:benign" | WHERE a == "b|c" | LIMIT 5');
    expect(toBenignQuery('FROM logs-*')).toBe('FROM logs-* | WHERE tags == "eval:benign"');
  });

  const run = (values: unknown[][] | Error) =>
    createIgnoresBenignEvaluator({
      esql: {
        query: jest.fn(async () => {
          if (values instanceof Error) throw values;
          return { values };
        }),
      },
    } as unknown as EsClient).evaluate(makeArgs(makeRule()));

  it('scores 1 when the rule stays silent on benign events', async () => {
    expect((await run([])).score).toBe(1);
  });

  it('scores 0 when the rule fires on a benign event', async () => {
    expect((await run([['chrome.exe']])).score).toBe(0);
  });

  it('is N/A when the query does not run', async () => {
    expect((await run(new Error('Unknown column [tags]'))).score).toBeNull();
  });
});

describe('agent scores in the direct mode', () => {
  it('scores Tool Routing and Trajectory N/A when no agent ran', async () => {
    const evaluators: RuleEvaluator[] = [];
    const executorClient = {
      runExperiment: jest.fn(async (_experiment: unknown, list: RuleEvaluator[]) => {
        evaluators.push(...list);
      }),
    };
    await createEvaluateDataset({
      ruleCreationClient: {} as never,
      evaluators: { traceBasedEvaluators: {} } as never,
      executorClient: executorClient as never,
      esClient: {} as EsClient,
      traceEsClient: {} as never,
      log: { info: jest.fn(), warning: jest.fn(), debug: jest.fn() } as never,
    })({ dataset: { name: 'd', description: '', examples: [] } });

    const agentScores = evaluators.filter(({ name }) => /^(Tool Routing|Trajectory)/.test(name));
    expect(agentScores.length).toBeGreaterThan(0);
    for (const evaluator of agentScores) {
      const args = {
        ...noRule,
        output: { ...noRule.output, draftingMode: 'direct' } as RuleCreationResult,
      };
      expect((await evaluator.evaluate(args)).score).toBeNull();
    }
  });
});
