/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { computeScheduleFingerprint } from './schedule_fingerprint';

describe('computeScheduleFingerprint', () => {
  it('is stable for the same yaml', () => {
    expect(computeScheduleFingerprint('name: a\nsteps: []')).toBe(
      computeScheduleFingerprint('name: a\nsteps: []')
    );
  });

  it('changes when any character of the yaml changes', () => {
    expect(computeScheduleFingerprint('name: a')).not.toBe(computeScheduleFingerprint('name: b'));
    expect(computeScheduleFingerprint('name: a')).not.toBe(computeScheduleFingerprint('name: a '));
  });

  it('is a fixed-length hex digest that fits a keyword field', () => {
    expect(computeScheduleFingerprint('')).toMatch(/^[0-9a-f]{64}$/);
  });
});
