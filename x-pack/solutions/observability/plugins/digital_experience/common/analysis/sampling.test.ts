/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { estimateOf, hashSliceCondition, PROBE_SLICE, sessionSlice, sliceFor } from './sampling';

/** The sessions a read needs, as a journey's. */
const TARGET = 15_000;

describe('sessionSlice', () => {
  it.each([
    [1, 1 / 2, '800'],
    [4, 1 / 16, '100'],
    [8, 1 / 256, '010'],
    [12, 1 / 4096, '001'],
  ])(
    'takes 1 / 2^%p of the sessions as the ids below a bound of digits',
    (exponent, share, below) => {
      expect(sessionSlice(exponent)).toEqual({ share, below });
    }
  );

  it('splits ids in either case alike, as its bound has no letters', () => {
    const below = (id: string) => id < sessionSlice(4).below;

    expect(['0F3A', '0f3a', '0000'].map(below)).toEqual([true, true, true]);
    expect(['1A00', '1a00', 'A000', 'a000'].map(below)).toEqual([false, false, false, false]);
  });

  it('probes one 256th of the sessions', () => {
    expect(PROBE_SLICE).toEqual({ share: 1 / 256, below: '010' });
  });
});

describe('sliceFor', () => {
  it('reads every session when the probe finds none, or no more than the read needs', () => {
    expect(sliceFor(0, TARGET)).toBeUndefined();
    expect(sliceFor(Math.floor(TARGET / 256), TARGET)).toBeUndefined();
  });

  it('takes the smallest power of two of the sessions that still holds what the read needs', () => {
    // 1,240 of 1 / 256 is about 317,000 sessions: 1 / 16 of them is about 19,800.
    expect(sliceFor(1240, TARGET)).toEqual(sessionSlice(4));
    // About 74,500: a quarter of them is about 18,600.
    expect(sliceFor(291, TARGET)).toEqual(sessionSlice(2));
  });

  it('takes one 4,096th at the least', () => {
    expect(sliceFor(10_000_000, TARGET)).toEqual(sessionSlice(12));
  });
});

describe('estimateOf', () => {
  it('counts the sessions of a slice as many as there are of all of them', () => {
    expect(estimateOf(19_843, 1 / 16)).toBe(317_488);
    expect(estimateOf(7, 1)).toBe(7);
  });
});

describe('hashSliceCondition', () => {
  it('keeps the keys whose hash is below the bound of the slice', () => {
    expect(hashSliceCondition('user_id', sessionSlice(4))).toBe(
      'SUBSTRING(MD5(user_id), 1, 3) < "100"'
    );
  });

  it('takes the same bound as the slice takes of ids, so that both keep the same share', () => {
    expect(hashSliceCondition('k', sessionSlice(1))).toContain('< "800"');
    expect(hashSliceCondition('k', PROBE_SLICE)).toContain('< "010"');
  });
});
