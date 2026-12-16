/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { IndexPattern, IndexPatternField } from '@kbn/lens-common';
import { getDateHistogramTimeZone } from './get_date_histogram_time_zone';

const indexPatternWith = (field: Partial<IndexPatternField>): IndexPattern =>
  ({
    getFieldByName: (name: string) =>
      name === '@timestamp' ? { name, type: 'date', ...field } : undefined,
  }) as unknown as IndexPattern;

describe('getDateHistogramTimeZone', () => {
  it('uses the configured time zone by default', () => {
    expect(getDateHistogramTimeZone(indexPatternWith({}), '@timestamp', 'Asia/Kolkata')).toBe(
      'Asia/Kolkata'
    );
  });

  it('uses the configured time zone without a source field', () => {
    expect(getDateHistogramTimeZone(indexPatternWith({}), undefined, 'Asia/Kolkata')).toBe(
      'Asia/Kolkata'
    );
  });

  it('forces UTC for a field that requires it', () => {
    const indexPattern = indexPatternWith({ timeZone: ['UTC'] });

    expect(getDateHistogramTimeZone(indexPattern, '@timestamp', 'Asia/Kolkata')).toBe('UTC');
  });

  it('uses the rollup time zone of the field', () => {
    const indexPattern = indexPatternWith({
      aggregationRestrictions: {
        date_histogram: { agg: 'date_histogram', time_zone: 'Europe/Rome' },
      },
    });

    expect(getDateHistogramTimeZone(indexPattern, '@timestamp', 'Asia/Kolkata')).toBe(
      'Europe/Rome'
    );
  });
});
