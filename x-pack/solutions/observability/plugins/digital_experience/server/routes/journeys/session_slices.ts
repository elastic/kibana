/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { JOURNEY_MAX_SESSIONS } from '../../../common/journeys';

/**
 * A share of an application's sessions, by their ids. EDOT Browser takes them from
 * `crypto.randomUUID()`, so the ids below a bound are a random share of the sessions, and a range on
 * the id is an index lookup: Elasticsearch reads none of the other sessions' events.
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
 * The sessions a read aims for when it takes a slice of them: half again the sample, as the
 * sessions in a slice vary around their share.
 */
export const JOURNEY_SLICE_SESSIONS = JOURNEY_MAX_SESSIONS * 1.5;

/**
 * The slice a read takes for at least `target` sessions, judged from how many `PROBE_SLICE` held:
 * the smallest power of two of them, so a few sessions more or fewer from one request to the next
 * rarely change it. `undefined` to read every session, when they are no more than `target`.
 */
export const sliceFor = (
  probed: number,
  target: number = JOURNEY_SLICE_SESSIONS
): SessionSlice | undefined => {
  const exponent = Math.min(
    MAX_EXPONENT,
    Math.floor(Math.log2(probed / PROBE_SLICE.share / target))
  );
  return exponent >= 1 ? sessionSlice(exponent) : undefined;
};

/** A count of the sessions of a slice, as many as there are of all of them. */
export const estimateOf = (count: number, share: number): number => Math.round(count / share);
