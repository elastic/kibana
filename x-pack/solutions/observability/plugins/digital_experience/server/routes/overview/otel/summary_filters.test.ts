/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SummariesReach } from '../../../services/sessions/summaries_reach';
import { canRateSessions, canScoreSessions } from './summary_filters';

const START = 1_000;
const REACH: SummariesReach = {
  until: START + 1,
  lagThresholdMs: 5 * 60 * 1000,
  from: 0,
  summarizedFrom: null,
};

describe('canRateSessions', () => {
  it('rates the sessions of a range that starts before the summaries reach', () => {
    expect(canRateSessions(START, REACH)).toBe(true);
    expect(canRateSessions(START, REACH, {}, undefined)).toBe(true);
  });

  it('does not rate them without a reach', () => {
    expect(canRateSessions(START, null)).toBe(false);
  });

  it('does not rate a range that starts at or after the reach', () => {
    expect(canRateSessions(REACH.until, REACH)).toBe(false);
    expect(canRateSessions(REACH.until + 1, REACH)).toBe(false);
  });

  it('does not rate them with a page filter', () => {
    expect(
      canRateSessions(START, REACH, { pageUrl: [{ value: '/checkout', exclude: false }] })
    ).toBe(false);
    expect(
      canRateSessions(START, REACH, { pageContains: [{ value: 'checkout', exclude: false }] })
    ).toBe(false);
  });

  it('does not rate them with a KQL query', () => {
    expect(canRateSessions(START, REACH, {}, { term: { 'url.path': '/checkout' } })).toBe(false);
  });

  it('keeps rating them with the filters the summaries have', () => {
    expect(canRateSessions(START, REACH, { browser: [{ value: 'Chrome', exclude: false }] })).toBe(
      true
    );
  });
});

describe('canScoreSessions', () => {
  const SCORE_REACH: SummariesReach = { ...REACH, from: 500 };

  it('scores a range that starts at or after the first summary and before the reach ends', () => {
    expect(canScoreSessions(START, SCORE_REACH)).toBe(true);
    expect(canScoreSessions(SCORE_REACH.from, SCORE_REACH)).toBe(true);
  });

  it('does not score a range that starts before the first summary', () => {
    expect(canScoreSessions(SCORE_REACH.from - 1, SCORE_REACH)).toBe(false);
    // The Sessions list only needs the summaries to reach into the range.
    expect(canRateSessions(SCORE_REACH.from - 1, SCORE_REACH)).toBe(true);
  });

  it('does not score a range that starts at or after the end of the reach', () => {
    expect(canScoreSessions(SCORE_REACH.until, SCORE_REACH)).toBe(false);
    expect(canScoreSessions(SCORE_REACH.until + 1, SCORE_REACH)).toBe(false);
  });

  it('does not score without a reach', () => {
    expect(canScoreSessions(START, null)).toBe(false);
  });

  it('starts from the actual start of the summaries when it is known', () => {
    const backfilled = { ...REACH, from: 0, summarizedFrom: 900 };
    expect(canScoreSessions(900, backfilled)).toBe(true);
    expect(canScoreSessions(899, backfilled)).toBe(false);
    expect(canScoreSessions(899, { ...backfilled, summarizedFrom: null })).toBe(true);
  });

  it('does not score with a page filter or a KQL query', () => {
    expect(
      canScoreSessions(START, REACH, { pageUrl: [{ value: '/checkout', exclude: false }] })
    ).toBe(false);
    expect(canScoreSessions(START, REACH, {}, { term: { 'url.path': '/checkout' } })).toBe(false);
  });

  it('keeps scoring with the filters the summaries have', () => {
    expect(canScoreSessions(START, REACH, { browser: [{ value: 'Chrome', exclude: false }] })).toBe(
      true
    );
  });
});
