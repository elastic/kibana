/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { TriagerAnswer } from '../../../common/detection_triager_answer';
import { triagerCase, validAnswer } from '../../test_utils/triager_case';
import { validateAnswer } from './validate_answer';
import type { ValidateAnswerParams } from './validate_answer';

const run = (answer: TriagerAnswer, overrides: Partial<ValidateAnswerParams> = {}) =>
  validateAnswer({
    answer,
    judgeCase: triagerCase,
    returnedRows: { E1: 2 },
    dependencyLookups: {},
    ...overrides,
  });

describe('validateAnswer', () => {
  it('returns a valid answer as it is, with no corrections', () => {
    expect(run(validAnswer)).toEqual({ status: 'valid', answer: validAnswer, corrections: [] });
  });

  describe('citations of what the case or the tools never held are invalid', () => {
    it.each([
      [
        'evidence outside the case',
        { verdicts: [{ ...validAnswer.verdicts[0], evidence_id: 'E9' }] },
      ],
      ['a join with a non-candidate event', { join_event_id: 'event-9' }],
      [
        'two verdicts for one evidence item',
        { verdicts: [...validAnswer.verdicts, validAnswer.verdicts[0]] },
      ],
      [
        'a row the tool did not return (row 3 of 2)',
        { verdicts: [{ ...validAnswer.verdicts[0], row_refs: ['E1#3'] }] },
      ],
      ['a severity row of an item that returned none', { severity_row_refs: ['E2#1'] }],
      [
        'impact evidence outside the case',
        { impact: { affected: [], gaps: [{ name: 'x', note: 'n', evidence_ids: ['E7'] }] } },
      ],
      [
        'a reach numerator over its denominator',
        {
          impact: {
            affected: [],
            gaps: [],
            reach: { numerator: 5, denominator: 3, unit: 'requests', evidence_ids: ['E1'] },
          },
        },
      ],
    ])('%s', (_name, override) => {
      expect(run({ ...validAnswer, ...override })).toMatchObject({ status: 'invalid' });
    });
  });

  it('lets a new-episode answer join the closed event it would reopen', () => {
    const newEpisode = {
      kind: 'new_episode',
      closed_event: { id: 'closed-1' },
      evidence: triagerCase.evidence,
    } as unknown as ValidateAnswerParams['judgeCase'];

    expect(
      run({ ...validAnswer, join_event_id: 'closed-1' }, { judgeCase: newEpisode })
    ).toMatchObject({ status: 'valid' });
    expect(
      run({ ...validAnswer, join_event_id: 'event-1' }, { judgeCase: newEpisode })
    ).toMatchObject({ status: 'invalid' });
  });

  describe('corrections', () => {
    it('turns confirms and off_topic on evidence that is not found into inconclusive', () => {
      const result = run({
        ...validAnswer,
        verdicts: [
          validAnswer.verdicts[0],
          { evidence_id: 'E2', verdict: 'confirms', note: 'x' },
          { evidence_id: 'E3', verdict: 'off_topic', note: 'x' },
          { evidence_id: 'E4', verdict: 'confirms', note: 'x' },
        ],
      });

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.verdicts.map(({ verdict }) => verdict)).toEqual([
        'confirms',
        'inconclusive',
        'inconclusive',
        'inconclusive',
      ]);
      expect(result.corrections.map(({ code }) => code)).toEqual([
        'verdict_without_rows',
        'verdict_without_rows',
        'verdict_without_rows',
      ]);
    });

    it.each([
      ['no entry', {}],
      ['an explicit 0', { E1: 0 }],
    ])(
      'turns off_topic on found evidence with %s in returnedRows into inconclusive',
      (_name, returnedRows) => {
        const result = run(
          {
            ...validAnswer,
            verdicts: [
              { evidence_id: 'E1', verdict: 'off_topic', note: 'x' },
              ...validAnswer.verdicts.slice(1),
            ],
          },
          { returnedRows }
        );

        expect(result).toMatchObject({ status: 'valid' });
        if (result.status !== 'valid') return;
        expect(result.answer.verdicts[0].verdict).toBe('inconclusive');
        expect(result.corrections).toEqual([
          expect.objectContaining({ code: 'verdict_without_rows', path: 'verdicts[0]' }),
        ]);
      }
    );

    it('records evidence without a verdict as inconclusive', () => {
      const result = run({ ...validAnswer, verdicts: [validAnswer.verdicts[0]] });

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.verdicts.map(({ evidence_id: id }) => id)).toEqual([
        'E1',
        'E2',
        'E3',
        'E4',
      ]);
      expect(result.corrections.map(({ code }) => code)).toEqual([
        'verdict_missing',
        'verdict_missing',
        'verdict_missing',
      ]);
    });

    it.each([
      ['no row', undefined],
      ['only rows of another evidence item', ['E2#1']],
    ])('turns a refutation that cites %s into inconclusive', (_name, rowRefs) => {
      const result = run(
        {
          ...validAnswer,
          verdicts: [{ evidence_id: 'E1', verdict: 'refutes', note: 'x', row_refs: rowRefs }],
        },
        { returnedRows: { E1: 2, E2: 1 } }
      );

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.verdicts[0].verdict).toBe('inconclusive');
      expect(result.corrections[0].code).toBe('unsupported_refutation');
    });

    it('keeps a refutation that cites a returned row', () => {
      const result = run({
        ...validAnswer,
        verdicts: [{ evidence_id: 'E1', verdict: 'refutes', note: 'healthy', row_refs: ['E1#2'] }],
      });

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.verdicts[0].verdict).toBe('refutes');
    });

    it('drops the join of a refuted signal and says so', () => {
      const result = run({
        ...validAnswer,
        verdicts: [{ evidence_id: 'E1', verdict: 'refutes', note: 'healthy', row_refs: ['E1#2'] }],
      });

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer).not.toHaveProperty('join_event_id');
      expect(result.answer).not.toHaveProperty('join_reason');
      expect(result.corrections.map(({ code }) => code)).toContain('join_on_refuted_signal');
    });

    it.each([
      ['a lowering with no row', { severity: 'low' as const }, 'medium', 'unsupported_lowering'],
      ['critical with no row', { severity: 'critical' as const }, 'high', 'unsupported_critical'],
    ])('corrects %s', (_name, override, expected, code) => {
      const result = run({ ...validAnswer, ...override });

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.severity).toBe(expected);
      expect(result.corrections.map((correction) => correction.code)).toEqual([code]);
    });

    it.each([['low' as const], ['critical' as const]])(
      'keeps %s when it cites a returned row',
      (severity) => {
        const result = run({ ...validAnswer, severity, severity_row_refs: ['E1#1'] });

        expect(result).toMatchObject({ status: 'valid', corrections: [] });
        if (result.status !== 'valid') return;
        expect(result.answer.severity).toBe(severity);
      }
    );
  });

  describe('impact.affected.in_topology comes from the lookups', () => {
    const affected = (extra: object = {}) => ({
      name: 'checkout',
      kind: 'service',
      role: 'origin' as const,
      evidence_ids: ['E1'],
      ...extra,
    });

    it.each([
      ['in the map, whatever whitespace the name has', ' checkout ', { checkout: true }, true],
      ['not in the map', 'checkout', { checkout: false }, false],
      ['looked up but the map could not say', 'checkout', { checkout: null }, null],
      ['never looked up', 'checkout', {}, null],
      ['never looked up, named like an Object member', 'constructor', {}, null],
    ])('%s', (_title, name, dependencyLookups, expected) => {
      const result = run(
        { ...validAnswer, impact: { affected: [affected({ name })], gaps: [] } },
        { dependencyLookups }
      );

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.impact?.affected[0].in_topology).toBe(expected);
    });

    it('lists a name the map does not hold as a gap, once', () => {
      const result = run(
        {
          ...validAnswer,
          impact: { affected: [affected(), affected({ name: ' checkout ' })], gaps: [] },
        },
        { dependencyLookups: { checkout: false } }
      );

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.impact?.gaps).toEqual([
        { name: 'checkout', note: expect.any(String), evidence_ids: ['E1'] },
      ]);
    });

    it('overwrites a value the model wrote and says so', () => {
      const result = run(
        { ...validAnswer, impact: { affected: [affected({ in_topology: true })], gaps: [] } },
        { dependencyLookups: { checkout: false } }
      );

      expect(result).toMatchObject({ status: 'valid' });
      if (result.status !== 'valid') return;
      expect(result.answer.impact?.affected[0].in_topology).toBe(false);
      expect(result.corrections.map(({ code }) => code)).toEqual(['in_topology_overwritten']);
    });
  });
});
