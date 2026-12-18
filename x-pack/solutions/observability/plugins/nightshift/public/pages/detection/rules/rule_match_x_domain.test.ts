/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getRuleMatchXDomain } from './rule_match_x_domain';

const MINUTE = 60 * 1000;
const HORIZON = 7 * MINUTE;
const NOW = 1000 * MINUTE;
const bucketStarts = [90, 100, 110].map((minute) => minute * MINUTE);

describe('getRuleMatchXDomain', () => {
  it('reaches the range end and shades from the write horizon for a range ending now', () => {
    const domain = getRuleMatchXDomain({
      bucketStarts: [980, 990].map((minute) => minute * MINUTE),
      range: { start: 960 * MINUTE, end: NOW },
      writeHorizonMs: HORIZON,
      now: NOW,
    });
    expect(domain).toMatchObject({
      minInterval: 10 * MINUTE,
      lastBucketEnd: 1000 * MINUTE,
      max: 1000 * MINUTE,
      range: { start: 960 * MINUTE, end: NOW - HORIZON },
    });
  });

  it('shades only the partial last bucket for a range that ended before the horizon', () => {
    const domain = getRuleMatchXDomain({
      bucketStarts,
      range: { start: 85 * MINUTE, end: 115 * MINUTE },
      writeHorizonMs: HORIZON,
      now: NOW,
    });
    expect(domain).toMatchObject({
      min: 85 * MINUTE,
      lastBucketEnd: 120 * MINUTE,
      range: { start: 85 * MINUTE, end: 115 * MINUTE },
    });
  });

  it('has no domain without two buckets to measure the interval from', () => {
    expect(
      getRuleMatchXDomain({
        bucketStarts: [100 * MINUTE],
        range: { start: 100 * MINUTE, end: 150 * MINUTE },
        writeHorizonMs: HORIZON,
        now: NOW,
      })
    ).toBeUndefined();
  });
});
