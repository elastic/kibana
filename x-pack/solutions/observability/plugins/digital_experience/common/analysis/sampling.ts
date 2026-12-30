/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * A share of an application's sessions, by their ids. EDOT Browser takes them from
 * `crypto.randomUUID()`, so the ids below a bound are a random share of the sessions, and a range on
 * the id is an index lookup: Elasticsearch reads none of the other sessions' events. A key that is
 * not random, such as a user id, is sliced by its hash instead (`hashSliceCondition`).
 */
export interface SessionSlice {
  /** More than 0, less than 1. */
  share: number;
  /** The ids below this one. */
  below: string;
}

/** The finest slice is one 4,096th: three hex digits of an id. */
const SLICE_DIGITS = 3;
const MAX_EXPONENT = SLICE_DIGITS * 4;

/**
 * The slice of 1 / 2^`exponent` of the sessions, `exponent` from 1 to 12. Its bound is a power of
 * two in hex, all digits, so ids in upper and in lower case split alike.
 */
export const sessionSlice = (exponent: number): SessionSlice => ({
  share: 2 ** -exponent,
  below: (2 ** (MAX_EXPONENT - exponent)).toString(16).padStart(SLICE_DIGITS, '0'),
});

/** The slice a read counts first, to judge how many sessions there are: one 256th. */
export const PROBE_SLICE = sessionSlice(8);

/**
 * The slice a read takes for at least `target` sessions, judged from how many `PROBE_SLICE` held:
 * the smallest power of two of them, so a few sessions more or fewer from one request to the next
 * rarely change it. `undefined` to read every session, when they are no more than `target`.
 */
export const sliceFor = (probed: number, target: number): SessionSlice | undefined => {
  const exponent = Math.min(
    MAX_EXPONENT,
    Math.floor(Math.log2(probed / PROBE_SLICE.share / target))
  );
  return exponent >= 1 ? sessionSlice(exponent) : undefined;
};

/** A count of the sessions of a slice, as many as there are of all of them. */
export const estimateOf = (count: number, share: number): number => Math.round(count / share);

/**
 * The ES|QL condition that keeps the rows whose key, an expression, hashes into `slice`: the same
 * share of the keys as the slice takes of random ids, for keys that are not random. A key is in or
 * out whole, so what is counted by it (a person's sessions, say) is never cut apart. The hash is
 * lowercase hex, which the bound of a slice, all digits, splits as it splits ids.
 */
export const hashSliceCondition = (keyExpression: string, { below }: SessionSlice): string =>
  `SUBSTRING(MD5(${keyExpression}), 1, ${SLICE_DIGITS}) < ${JSON.stringify(below)}`;
