/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import { describeGap, describeGaps } from '../packaging/dedupe_coverage_gaps';
import { unlinkedMatchGapDetail } from './unlinked_match_text';

const REASON = 'synthetic-model-reason-sentinel';

const detail = (validation?: HuntUnlinkedMatchValidation) =>
  unlinkedMatchGapDetail({ techniqueId: 'T1059', rowCount: 3, rowLimitReached: false, validation });

describe('unlinkedMatchGapDetail', () => {
  it('reads as before when the match was not checked', () => {
    expect(
      unlinkedMatchGapDetail({ techniqueId: 'T1059', rowCount: 1, rowLimitReached: true })
    ).toBe(
      'Needs review: the query for T1059 matched at least 1 row in the hunt window. It filters on ' +
        'no extracted indicator and no matching row is on a host or user where IOC Hunt matched ' +
        'an indicator, so nothing ties them to this report. A review item opens for them if a run ' +
        'that retires the report finds them.'
    );
  });

  it.each([
    {
      validation: { outcome: 'suspected', severity: 'critical', reason_code: 'attack' },
      label: 'Suspected hit, critical',
      sentence: 'The model read the rows as consistent with attack activity.',
    },
    {
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'read_as_routine' },
      label: 'Needs review, low',
      sentence: 'The model read the rows as routine activity, and a person still has to look.',
    },
    {
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'inconclusive' },
      label: 'Needs review, low',
      sentence: 'The model could not tell from the rows whether this is attack activity.',
    },
    {
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'row_limit' },
      label: 'Needs review, low',
      sentence: 'More rows matched than the model check reads, so the check cannot settle it.',
    },
    {
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'check_failed' },
      label: 'Needs review, low',
      sentence: 'The model check of the rows failed.',
    },
    {
      validation: { outcome: 'needs_review', severity: 'low', reason_code: 'not_validated' },
      label: 'Needs review, low',
      sentence: 'The hunt ran out of time before the model checked the rows.',
    },
  ] as const)(
    'leads with "$label" and says what the check found for $validation.reason_code, never the reason',
    ({ validation, label, sentence }) => {
      const text = detail({ ...validation, reason: REASON });

      expect({
        label: text.split(':')[0],
        sentence: text.includes(sentence),
        reason: text.includes(REASON),
        readsCleared: /benign|clean|not a hit/i.test(text),
      }).toEqual({ label, sentence: true, reason: false, readsCleared: false });
    }
  );

  it('stays out of the coverage prose packaging writes', () => {
    const gap = {
      reason: 'unlinked_to_report' as const,
      technique_id: 'T1059',
      detail: detail({
        outcome: 'suspected',
        severity: 'critical',
        reason_code: 'attack',
        verdict: 'needs_more_work',
        reason: REASON,
      }),
    };

    const prose = [describeGap(gap), describeGaps({ gaps: [gap], atLeast: false })].join('\n');

    expect({
      outcome: prose.includes('Suspected'),
      severity: prose.includes('critical'),
      reason: prose.includes(REASON),
    }).toEqual({ outcome: false, severity: false, reason: false });
  });
});
