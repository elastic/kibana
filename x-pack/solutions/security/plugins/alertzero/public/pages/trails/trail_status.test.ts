/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getExecutionStatusKind, isPendingStatus } from './trail_status';

describe('isPendingStatus', () => {
  it.each([
    ['in_progress', true],
    ['pending_creation', true],
    ['completed', false],
    ['failed', false],
    ['skipped', false],
    ['unavailable', false],
    ['something_new', false],
  ])('%s is %s', (status, expected) => {
    expect(isPendingStatus(status)).toBe(expected);
  });
});

describe('getExecutionStatusKind', () => {
  it.each([
    ['completed', 'completed'],
    ['running', 'in_progress'],
    ['queued', 'in_progress'],
    ['pending', 'in_progress'],
    ['waiting', 'in_progress'],
    ['waiting_for_input', 'in_progress'],
    ['waiting_for_child', 'in_progress'],
    ['failed', 'failed'],
    ['cancelled', 'failed'],
    ['timed_out', 'failed'],
    ['something_new', 'other'],
  ])('maps %s to %s', (status, kind) => {
    expect(getExecutionStatusKind(status)).toBe(kind);
  });
});
