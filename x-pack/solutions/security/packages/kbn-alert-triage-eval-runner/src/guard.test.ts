/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { guardRows, guardedKeyOf } from './guard';
import type { ResultRow } from './run';

const row = (
  variantKey: string,
  recordId: string,
  repeat: number,
  attackProbability: number,
  lane: ResultRow['lane']
): ResultRow => ({
  requestId: `${variantKey}-${recordId}`,
  variantKey,
  recordId,
  repeat,
  batchSize: 1,
  attackProbability,
  confidence: 0.95,
  lane,
  latencyMs: 1,
});

const options = { baseKey: 'base', withKey: 'known', maxBase: 0.1 };

describe('guardRows', () => {
  it('keeps a benign verdict only when the same repeat of the base run is below the bound', () => {
    const guarded = guardRows(
      [row('base', 'a', 0, 0.04, 'benign'), row('base', 'b', 0, 0.3, 'middle')],
      [row('known', 'a', 0, 0.02, 'benign'), row('known', 'b', 0, 0.02, 'benign')],
      options
    );
    expect(Object.fromEntries(guarded.map((item) => [item.recordId, item.lane]))).toEqual({
      a: 'benign',
      b: 'middle',
    });
  });

  it('never turns a non-benign verdict of the known run into a benign one', () => {
    const guarded = guardRows(
      [row('base', 'a', 0, 0.01, 'benign')],
      [row('known', 'a', 0, 0.5, 'middle')],
      options
    );
    expect(guarded[0].lane).toBe('middle');
  });

  it('pairs repeats one by one and names the guarded variant after the bound', () => {
    const guarded = guardRows(
      [row('base', 'a', 0, 0.04, 'benign'), row('base', 'a', 1, 0.2, 'middle')],
      [row('known', 'a', 0, 0.02, 'benign'), row('known', 'a', 1, 0.02, 'benign')],
      options
    );
    expect(guarded.map((item) => item.lane)).toEqual(['benign', 'middle']);
    expect(guarded.every((item) => item.variantKey === guardedKeyOf('known', 0.1))).toBe(true);
  });

  it('fails when a repeat has no base answer instead of passing it as benign', () => {
    expect(() => guardRows([], [row('known', 'a', 0, 0.02, 'benign')], options)).toThrow(
      /no base answer/
    );
  });
});
