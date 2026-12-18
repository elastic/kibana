/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { SESSION_SAMPLING_RATE } from '../../../common/session_sampling';
import { summaryWeightSum } from './session_weight';

describe('summaryWeightSum', () => {
  it('sums a script of the sessions the summaries stand for, reading the rate of the summary', () => {
    const { sum } = summaryWeightSum() as { sum: Record<string, any> };
    expect(sum.field).toBeUndefined();
    expect(sum.script.params).toEqual({ rate: SESSION_SAMPLING_RATE });
  });

  it('returns 1 / rate for a rate in (0, 1], and 1 for a missing one or outside of it', () => {
    const { source } = (summaryWeightSum() as { sum: { script: { source: string } } }).sum.script;
    expect(source).toContain('doc[params.rate].value');
    expect(source).toContain(': 1.0');
    expect(source).toContain('rate > 0 && rate <= 1');
    expect(source).toContain('valid ? 1 / rate : 1.0');
  });

  it('reads the rate only where the field is mapped and has a value, so an unmapped one cannot fail the search', () => {
    const { source } = (summaryWeightSum() as { sum: { script: { source: string } } }).sum.script;
    expect(source).toContain('doc.containsKey(params.rate) && doc[params.rate].size() > 0');
    expect(source.indexOf('doc.containsKey(params.rate)')).toBeLessThan(
      source.indexOf('doc[params.rate].value')
    );
  });

  it('scales the value of a field with the same rule', () => {
    const { sum } = summaryWeightSum('page_load_count') as {
      sum: { field: string; script: { source: string; params: unknown } };
    };
    expect(sum.field).toBe('page_load_count');
    expect(sum.script.source).toContain('valid ? _value / rate : _value');
    expect(sum.script.params).toEqual({ rate: SESSION_SAMPLING_RATE });
  });
});
