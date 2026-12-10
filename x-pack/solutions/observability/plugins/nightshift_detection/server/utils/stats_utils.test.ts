/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getBandThreshold, getCountFloor, MAD_SCALE } from './stats_utils';

describe('getCountFloor', () => {
  const settings = { noiseK: 3, maxDispersion: 25 };

  it('has a dispersion of 1 when the mean is 0', () => {
    expect(getCountFloor({ mean: 0, variance: 0, ...settings })).toEqual({
      floor: 3,
      dispersion: 1,
    });
  });

  it('keeps a dispersion of at least 1 for a quiet series', () => {
    const { floor, dispersion } = getCountFloor({ mean: 4, variance: 2, ...settings });
    expect(dispersion).toBe(1);
    expect(floor).toBeCloseTo(4 + 3 * Math.sqrt(5));
  });

  it('widens the floor with the variance over mean', () => {
    const { floor, dispersion } = getCountFloor({ mean: 4, variance: 12, ...settings });
    expect(dispersion).toBe(3);
    expect(floor).toBeCloseTo(4 + 3 * Math.sqrt(13));
  });

  it('caps the dispersion', () => {
    const { floor, dispersion } = getCountFloor({ mean: 2, variance: 1000, ...settings });
    expect(dispersion).toBe(25);
    expect(floor).toBeCloseTo(2 + 3 * Math.sqrt(51));
  });
});

describe('getBandThreshold', () => {
  it('adds the scaled deviations to the median', () => {
    expect(getBandThreshold({ median: 10, mad: 2, madK: 3, minDelta: 1 })).toBeCloseTo(
      10 + 3 * MAD_SCALE * 2
    );
  });

  it('uses the minimum delta when the series is flat', () => {
    expect(getBandThreshold({ median: 10, mad: 0, madK: 3, minDelta: 5 })).toBe(15);
  });

  it('never goes under the count floor', () => {
    expect(getBandThreshold({ median: 10, mad: 0, madK: 3, minDelta: 1, countFloor: 40 })).toBe(40);
  });

  it('ignores a count floor under the band', () => {
    expect(getBandThreshold({ median: 10, mad: 0, madK: 3, minDelta: 5, countFloor: 12 })).toBe(15);
  });
});
