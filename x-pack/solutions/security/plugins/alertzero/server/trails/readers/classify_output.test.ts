/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parseClassifyOutput } from './classify_output';

describe('parseClassifyOutput', () => {
  it('parses verdicts, missing ids and counts', () => {
    const parsed = parseClassifyOutput({
      verdicts: [
        {
          alert_id: 'a1',
          classification: 'false_positive',
          confidence_score: 0.9,
          rationale: 'benign admin task',
          contributing_factors: ['known tool', 'internal host'],
        },
        { alert_id: 'a2', classification: 'true_positive' },
      ],
      missing_alert_ids: ['a3'],
      true_positive_count: 1,
      false_positive_count: 1,
      inconclusive_count: 0,
    });

    expect(parsed).toEqual({
      verdicts: [
        {
          alertId: 'a1',
          classification: 'false_positive',
          confidenceScore: 0.9,
          rationale: 'benign admin task',
          contributingFactors: ['known tool', 'internal host'],
        },
        {
          alertId: 'a2',
          classification: 'true_positive',
          confidenceScore: undefined,
          rationale: undefined,
          contributingFactors: undefined,
        },
      ],
      missingAlertIds: ['a3'],
      truePositiveCount: 1,
      falsePositiveCount: 1,
      inconclusiveCount: 0,
    });
  });

  it('returns undefined for null, a string and an array', () => {
    expect(parseClassifyOutput(null)).toBeUndefined();
    expect(parseClassifyOutput('verdicts')).toBeUndefined();
    expect(
      parseClassifyOutput([{ alert_id: 'a1', classification: 'true_positive' }])
    ).toBeUndefined();
  });

  it('drops a verdict entry without alert_id', () => {
    const parsed = parseClassifyOutput({
      verdicts: [
        { classification: 'true_positive' },
        { alert_id: '', classification: 'true_positive' },
        { alert_id: 'a2' },
        'not an object',
        null,
        { alert_id: 'a4', classification: 'inconclusive', confidence_score: 'high' },
      ],
    });

    expect(parsed?.verdicts.map(({ alertId }) => alertId)).toEqual(['a4']);
    // A confidence that is not a number is dropped, not coerced.
    expect(parsed?.verdicts[0].confidenceScore).toBeUndefined();
    expect(parsed?.missingAlertIds).toEqual([]);
  });

  it('ignores non-string entries of the id and factor lists, and non-numeric counts', () => {
    const parsed = parseClassifyOutput({
      verdicts: [
        {
          alert_id: 'a1',
          classification: 'inconclusive',
          contributing_factors: ['ok', 3, null],
        },
      ],
      missing_alert_ids: ['m1', 4, ''],
      true_positive_count: '2',
    });

    expect(parsed?.verdicts[0].contributingFactors).toEqual(['ok']);
    expect(parsed?.missingAlertIds).toEqual(['m1']);
    expect(parsed?.truePositiveCount).toBeUndefined();
  });
});
