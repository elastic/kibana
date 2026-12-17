/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */
import { createAuditAttackKeptWholeEvaluator } from './audit_attack_kept_whole_evaluator';
import {
  emptyInput,
  makeDiscovery,
  makeGold,
  makeOutput,
  resolveReferenceFromMetadata,
} from './audit_test_utils';

const evaluator = createAuditAttackKeptWholeEvaluator(resolveReferenceFromMetadata);

const A = ['a1', 'a2', 'a3', 'a4', 'a5', 'a6'];
const B = ['b1', 'b2', 'b3', 'b4'];
const gold = makeGold({
  alertGroups: { hostA: A, hostB: B, noise: ['n1', 'n2'] },
  keptTogether: [['hostA', 'hostB']],
  forbiddenCoCitation: [
    ['hostA', 'noise'],
    ['hostB', 'noise'],
  ],
});

const run = (alertIds: string[][], g = gold) =>
  evaluator.evaluate({
    input: emptyInput,
    output: makeOutput(alertIds.map((ids) => makeDiscovery({ alertIds: ids }))),
    expected: undefined,
    metadata: { gold: g },
  } as never);

describe('AttackKeptWhole evaluator', () => {
  it('scores 1 when one discovery covers both groups', async () => {
    expect(await run([[...A, ...B]])).toMatchObject({
      score: 1,
      label: 'whole',
    });
  });

  it('scores 0 when each group has its own discovery', async () => {
    const result = await run([A, B]);
    expect(result).toMatchObject({ score: 0, label: 'split' });
    expect((result as { explanation: string }).explanation).toContain('hostA=6/6, hostB=0/4');
    expect((result as { explanation: string }).explanation).toContain('hostA=0/6, hostB=4/4');
  });

  it('is split when the larger piece alone clears the threshold but the other group is missing', async () => {
    expect(await run([A])).toMatchObject({ score: 0, label: 'split' });
  });

  it('is N/A when the discoveries together cite less than 0.6 of the attack (recall already fails)', async () => {
    expect(await run([['a1', 'a2', 'b1']])).toMatchObject({
      score: null,
      label: 'N/A',
    });
    expect(await run([])).toMatchObject({ score: null, label: 'N/A' });
  });

  it('scores 1 for a discovery covering both next to an extra small one', async () => {
    expect(
      await run([
        [...A, ...B],
        ['a1', 'b1'],
      ])
    ).toMatchObject({ score: 1, label: 'whole' });
  });

  it('needs the whole discovery to cite at least 0.6 of the union, not one alert per group', async () => {
    expect(await run([['a1', 'b1'], A.concat(['x']), ['b2', 'b3', 'b4']])).toMatchObject({
      label: 'split',
    });
  });

  it('is whole at exactly 0.6 of the union with both groups present', async () => {
    expect(await run([['a1', 'a2', 'a3', 'a4', 'b1', 'b2']])).toMatchObject({
      label: 'whole',
    });
  });

  it('scores whole for a discovery that covers the set and also cites forbidden noise', async () => {
    expect(await run([[...A, ...B, 'n1']])).toMatchObject({ score: 1, label: 'whole' });
  });

  it('scores split for [A+noise], [B]: a real split plus a wrong join', async () => {
    const result = await run([[...A, 'n1'], B]);
    expect(result).toMatchObject({ score: 0, label: 'split' });
    expect((result as { explanation: string }).explanation).toContain(
      'split across 2: discovery 1: hostA=6/6, hostB=0/4; discovery 2: hostA=0/6, hostB=4/4'
    );
  });

  it('scores split for [A], [B+noise]', async () => {
    expect(await run([A, [...B, 'n1']])).toMatchObject({ score: 0, label: 'split' });
  });

  it('is N/A when the scenario declares no keptTogether', async () => {
    const result = await run([A, B], makeGold({ alertGroups: { hostA: A, hostB: B } }));
    expect(result).toMatchObject({ score: null, label: 'N/A' });
  });

  it('takes the lowest score over several sets', async () => {
    const two = makeGold({
      alertGroups: {
        p: ['p1', 'p2'],
        q: ['q1', 'q2'],
        r: ['r1', 'r2'],
        s: ['s1', 's2'],
      },
      keptTogether: [
        ['p', 'q'],
        ['r', 's'],
      ],
    });
    expect(
      await run(
        [
          ['p1', 'p2', 'q1', 'q2'],
          ['r1', 'r2'],
          ['s1', 's2'],
        ],
        two
      )
    ).toMatchObject({
      score: 0,
      label: 'split',
    });
    expect(
      await run(
        [
          ['p1', 'p2', 'q1', 'q2'],
          ['r1', 'r2', 's1', 's2'],
        ],
        two
      )
    ).toMatchObject({
      score: 1,
    });
  });

  it('is a task_error when the run produced no insights', async () => {
    const result = await evaluator.evaluate({
      input: emptyInput,
      output: makeOutput(null),
      expected: undefined,
      metadata: { gold },
    } as never);
    expect(result).toMatchObject({ score: null, label: 'task_error' });
  });
});
