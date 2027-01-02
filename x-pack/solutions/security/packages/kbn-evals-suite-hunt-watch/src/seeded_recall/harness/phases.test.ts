/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { corpusGateAlertsDeltaMustBeZero, corpusGateWait, parseRuleIntervalMs } from './phases';

describe('C1 corpus gate (relative)', () => {
  it('passes on an empty index (delta 0)', () => {
    expect(corpusGateAlertsDeltaMustBeZero(0, 0)).toBeNull();
  });

  it('passes when pre-existing alerts survive untouched (golden: 233)', () => {
    expect(corpusGateAlertsDeltaMustBeZero(233, 233)).toBeNull();
  });

  it('fails when E0 adds alerts on top of pre-existing ones', () => {
    const failure = corpusGateAlertsDeltaMustBeZero(233, 236);
    expect(failure).not.toBeNull();
    expect(failure?.control).toBe('C1');
    expect(failure?.detail).toContain('3 new alerts');
    expect(failure?.detail).toContain('233 pre-existing');
  });

  it('fails when the index was empty and E0 alerts', () => {
    expect(corpusGateAlertsDeltaMustBeZero(0, 2)?.control).toBe('C1');
  });

  it('passes when pre-existing alerts expire during the wait (negative delta)', () => {
    expect(corpusGateAlertsDeltaMustBeZero(233, 230)).toBeNull();
  });
});

describe('C1 wait: one rule interval', () => {
  it('parses s/m/h/d intervals', () => {
    expect(parseRuleIntervalMs('30s')).toBe(30_000);
    expect(parseRuleIntervalMs('5m')).toBe(300_000);
    expect(parseRuleIntervalMs('1h')).toBe(3_600_000);
    expect(parseRuleIntervalMs('2d')).toBe(172_800_000);
  });

  it('returns null for missing or malformed intervals', () => {
    expect(parseRuleIntervalMs(undefined)).toBeNull();
    expect(parseRuleIntervalMs('')).toBeNull();
    expect(parseRuleIntervalMs('soon')).toBeNull();
    expect(parseRuleIntervalMs('-5m')).toBeNull();
  });

  it('waits the longest enabled interval', () => {
    const wait = corpusGateWait(['1m', '5m', '2m']);
    expect(wait.ms).toBe(300_000);
    expect(wait.reason).toBe('longest enabled rule interval 5m');
  });

  it('caps a long interval at 15m and says so', () => {
    const wait = corpusGateWait(['1h']);
    expect(wait.ms).toBe(900_000);
    expect(wait.reason).toBe('longest enabled rule interval 15m (capped from 60m)');
  });

  it('falls back to 5m when no interval parses', () => {
    const wait = corpusGateWait(['', 'soon']);
    expect(wait.ms).toBe(300_000);
    expect(wait.reason).toContain('5m fallback');
  });

  it('ignores unparsable intervals next to valid ones', () => {
    expect(corpusGateWait(['', '2m']).ms).toBe(120_000);
  });

  it('skips the wait when no rule is enabled and says why', () => {
    const wait = corpusGateWait([]);
    expect(wait.ms).toBe(0);
    expect(wait.reason).toBe('no enabled detection rule in the space');
  });
});
