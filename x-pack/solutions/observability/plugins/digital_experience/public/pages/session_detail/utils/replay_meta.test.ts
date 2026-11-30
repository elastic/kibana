/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toReplayMeta } from './replay_meta';

describe('toReplayMeta', () => {
  it('bounds the recording by the first and last event of the session', () => {
    expect(toReplayMeta('2026-11-01T10:00:00.000Z', '2026-11-01T10:01:30.000Z')).toEqual({
      startTimestamp: Date.parse('2026-11-01T10:00:00.000Z'),
      endTimestamp: Date.parse('2026-11-01T10:01:30.000Z'),
    });
  });

  it.each([
    ['start', 'not a date', '2026-11-01T10:01:30.000Z'],
    ['end', '2026-11-01T10:00:00.000Z', ''],
  ])('is undefined when the %s time does not parse', (_name, startTime, endTime) => {
    expect(toReplayMeta(startTime, endTime)).toBeUndefined();
  });
});
