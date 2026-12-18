/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/** The x domain of the rule matches chart and the span `Endzones` leaves unshaded. */
export interface RuleMatchXDomain {
  min: number;
  max: number;
  minInterval: number;
  /** The span the data covers: from the range start to where its last readable minute ends. */
  range: { start: number; end: number };
  lastBucketEnd: number;
}

/**
 * The x domain of the rule matches chart. It reaches the bucket that holds the range end, so a
 * range ending now is not cut short, and the data span ends at the write horizon: the server omits
 * the newest minutes, which rule runs have not written yet, so the shading covers them. Buckets are
 * fixed-size, so the interval is the smallest gap between them. Undefined with fewer than two
 * buckets.
 */
export const getRuleMatchXDomain = ({
  bucketStarts,
  range,
  writeHorizonMs,
  now,
}: {
  bucketStarts: readonly number[];
  range: { start: number; end: number };
  writeHorizonMs: number;
  now: number;
}): RuleMatchXDomain | undefined => {
  const keys = [...new Set(bucketStarts)].sort((a, b) => a - b);
  if (keys.length < 2) return undefined;
  const minInterval = keys.reduce(
    (min, key, index) => (index === 0 ? min : Math.min(min, key - keys[index - 1])),
    Number.MAX_SAFE_INTEGER
  );
  const lastBucketEnd = Math.max(range.end - minInterval, keys[keys.length - 1]) + minInterval;
  return {
    min: Math.min(keys[0], range.start),
    max: lastBucketEnd,
    minInterval,
    // Ranges that end before the horizon are read whole.
    range: { start: range.start, end: Math.min(range.end, now - writeHorizonMs) },
    lastBucketEnd,
  };
};
