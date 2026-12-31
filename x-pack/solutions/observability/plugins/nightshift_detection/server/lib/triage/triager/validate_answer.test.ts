/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { triagerAnswer } from '../../../test_utils/triager_fixtures';
import { validateAnswer } from './validate_answer';
import type { ValidationContext } from './validate_answer';

const OWN_REF = 'E1-pattern#1';
const LOGS_REF = 'logs-1a2b3c#2';

const context = (overrides: Partial<ValidationContext> = {}): ValidationContext => ({
  caseId: 'case-2',
  earlierCaseIds: new Set(['case-1']),
  candidateEventIds: new Set(['event-1']),
  scopedRefs: new Set([OWN_REF]),
  batchRefs: new Set([LOGS_REF]),
  evidenceIds: new Set(),
  renames: new Map(),
  ...overrides,
});

describe('validateAnswer', () => {
  it('accepts an answer that joins nothing', () => {
    const result = validateAnswer({ answer: triagerAnswer(), context: context() });

    expect(result).toMatchObject({ valid: true, corrections: [] });
  });

  it.each(['case-1', 'event-1'])('accepts a join to %s', (joinEventId) => {
    const answer = triagerAnswer({ join_event_id: joinEventId });

    expect(validateAnswer({ answer, context: context() }).valid).toBe(true);
  });

  it.each([
    ['itself', 'case-2'],
    ['a later or unknown case', 'case-3'],
  ])('rejects a join to %s', (_label, joinEventId) => {
    const answer = triagerAnswer({ join_event_id: joinEventId });

    expect(validateAnswer({ answer, context: context() })).toMatchObject({ valid: false });
  });

  it('rejects an answer that does not match the schema, such as a severity off the scale', () => {
    expect(
      validateAnswer({
        answer: { ...triagerAnswer(), severity: 'catastrophic' },
        context: context(),
      })
    ).toMatchObject({ valid: false });
    expect(validateAnswer({ answer: 'nope', context: context() })).toMatchObject({ valid: false });
  });

  it('drops a ref no call returned for the case and records it', () => {
    const answer = triagerAnswer({
      severity_row_refs: [OWN_REF, 'E2-pattern#1', LOGS_REF],
    });

    const result = validateAnswer({ answer, context: context() });

    expect(result).toMatchObject({
      valid: true,
      answer: { severity_row_refs: [OWN_REF, LOGS_REF] },
    });
    expect(result.corrections).toEqual([expect.stringContaining('dropped ref E2-pattern#1')]);
  });

  it('lets any case cite log refs from the batch', () => {
    const answer = triagerAnswer({ severity_row_refs: ['logs-ffffff#1', 'E1-example#1'] });
    const result = validateAnswer({
      answer,
      context: context({
        batchRefs: new Set(['logs-ffffff#1']),
        scopedRefs: new Set(),
      }),
    });

    expect(result).toMatchObject({
      valid: true,
      answer: { severity_row_refs: ['logs-ffffff#1'] },
    });
  });

  it('renames an original case ref under a repeated item', () => {
    const answer = triagerAnswer({ severity_row_refs: ['E1-pattern#2'] });
    const result = validateAnswer({
      answer,
      context: context({
        scopedRefs: new Set(['E3-pattern#2']),
        renames: new Map([['E1-pattern#2', 'E3-pattern#2']]),
      }),
    });

    expect(result).toMatchObject({ valid: true, answer: { severity_row_refs: ['E3-pattern#2'] } });
    expect(result.corrections).toEqual([expect.stringContaining('renamed ref E1-pattern#2')]);
  });

  it('rejects a refutes verdict left with no valid row', () => {
    const answer = triagerAnswer({
      verdicts: [{ evidence_id: 'E1', verdict: 'refutes', note: 'n', row_refs: ['E9-pattern#1'] }],
    });

    expect(
      validateAnswer({ answer, context: context({ evidenceIds: new Set(['E1']) }) })
    ).toMatchObject({
      valid: false,
      corrections: [expect.stringContaining('dropped ref E9-pattern#1')],
    });
  });

  it.each([{ evidenceIds: [] }, { evidenceIds: ['E2'] }, { evidenceIds: ['E1', 'E1'] }])(
    'rejects incomplete or invalid verdict IDs $evidenceIds',
    ({ evidenceIds }) => {
      const verdicts = evidenceIds.map((evidence_id) => ({
        evidence_id,
        verdict: 'confirms' as const,
        note: 'observed failure',
      }));

      expect(
        validateAnswer({
          answer: triagerAnswer({ verdicts }),
          context: context({ evidenceIds: new Set(['E1']) }),
        })
      ).toMatchObject({ valid: false });
    }
  );

  it.each(['high', 'critical'] as const)('downgrades unsupported %s severity', (severity) => {
    const result = validateAnswer({
      answer: triagerAnswer({
        severity,
        severity_row_refs: ['E9-pattern#1'],
        assessment_note: `Rated ${severity}.`,
      }),
      context: context(),
    });

    expect(result).toMatchObject({
      valid: true,
      answer: {
        severity: 'medium',
        severity_reason: expect.stringContaining('No valid severity citation'),
      },
      corrections: expect.arrayContaining([expect.stringContaining(`lowered from ${severity}`)]),
    });
    if (result.valid) expect(result.answer).not.toHaveProperty('assessment_note');
  });

  it.each(['E1-pattern#2', 'E3-pattern#2'])(
    'rejects a verdict citing another evidence item through %s',
    (ref) => {
      const result = validateAnswer({
        answer: triagerAnswer({
          verdicts: [
            { evidence_id: 'E1', verdict: 'refutes', note: 'no failure', row_refs: [ref] },
            { evidence_id: 'E3', verdict: 'inconclusive', note: 'not measured' },
          ],
        }),
        context: context({
          evidenceIds: new Set(['E1', 'E3']),
          scopedRefs: new Set(['E3-pattern#2']),
          renames: new Map([['E1-pattern#2', 'E3-pattern#2']]),
        }),
      });

      expect(result).toMatchObject({
        valid: false,
        reason: 'the refutes verdict on E1 has no valid row left',
      });
    }
  );

  it('keeps a verdict whose valid rows remain', () => {
    const answer = triagerAnswer({
      verdicts: [
        { evidence_id: 'E1', verdict: 'refutes', note: 'n', row_refs: [OWN_REF, 'E9-pattern#1'] },
      ],
    });

    expect(
      validateAnswer({ answer, context: context({ evidenceIds: new Set(['E1']) }) })
    ).toMatchObject({
      valid: true,
      answer: { verdicts: [{ row_refs: [OWN_REF] }] },
    });
  });
});
