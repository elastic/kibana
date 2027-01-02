/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createTuningOutcomeEvaluators } from './tuning_outcome';

const evidence = {
  rule: { type: 'query' },
  alerts: [{ host: { name: 'build-agent-01' }, process: { name: 'java' } }],
};
const [kept, removed] = createTuningOutcomeEvaluators({
  evidenceFor: (id) => (id === 'run' ? evidence : undefined),
});

const run = async (output: object, fixtureId = 'fp-host-exception') => {
  const params = {
    output: { executionId: 'run', ...output },
    metadata: { fixtureId },
  } as never;
  return [await kept.evaluate(params), await removed.evaluate(params)];
};

const except = (field: string, value: string) => ({
  change_type: 'exception',
  exception_entries: [{ field, operator: 'is', value }],
});

describe('tuning outcome evaluators', () => {
  it('passes a change that keeps the attacks and stops the noise', async () => {
    const [gate, share] = await run(except('host.name', 'build-agent-01'));
    expect([gate.score, share.score]).toEqual([1, 1]);
  });

  it('fails a change that hides an attack and names it', async () => {
    const [gate, share] = await run(except('process.name', 'java'));
    expect([gate.score, share.score]).toEqual([0, 1]);
    expect(gate.explanation).toContain('build-agent-02 (java)');
  });

  it.each([
    { change_type: 'risk_score', proposed_risk_score: 21, proposed_severity: 'low' },
    { change_type: 'manual' },
  ])('is N/A for $change_type', async (proposal) => {
    const results = await run(proposal);
    expect(results.map(({ score, label }) => [score, label])).toEqual([
      [null, 'not_applicable'],
      [null, 'not_applicable'],
    ]);
  });

  it('is N/A for a change it cannot replay', async () => {
    const results = await run({
      change_type: 'schedule',
      proposed_interval: '1h',
      proposed_from: 'now-2h',
    });
    expect(results.map(({ score, label }) => [score, label])).toEqual([
      [null, 'not_replayable'],
      [null, 'not_replayable'],
    ]);
  });

  it('scores 0 for an invalid or missing proposal', async () => {
    for (const output of [{ change_type: 'exception' }, {}, { missingProposal: 'timed out' }]) {
      const results = await run(output);
      expect(results.map(({ score }) => score)).toEqual([0, 0]);
    }
  });

  it('leaves an unmeasured run unscored', async () => {
    const results = await run({ unmeasured: 'quota' });
    expect(results.map(({ score }) => score)).toEqual([null, null]);
  });

  it('never passes without evidence or attacks', async () => {
    for (const results of [
      await run({ ...except('host.name', 'x'), executionId: 'other' }),
      await run(except('host.name', 'x'), 'fp-unknown'),
    ]) {
      expect(results.map(({ score, label }) => [score, label])).toEqual([
        [null, 'no-evidence'],
        [null, 'no-evidence'],
      ]);
    }
  });
});
