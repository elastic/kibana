/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { formatAppStart } from './format_app_start';

describe('formatAppStart', () => {
  it('gives the cold start first, with its type', () => {
    expect(formatAppStart({ coldStartAvgMs: 850, warmStartAvgMs: 300 })).toBe('850 ms (cold)');
  });

  it('gives the warm start of a session without a cold one', () => {
    expect(formatAppStart({ coldStartAvgMs: null, warmStartAvgMs: 300 })).toBe('300 ms (warm)');
  });

  it('is null without a start', () => {
    expect(formatAppStart({ coldStartAvgMs: null, warmStartAvgMs: null })).toBeNull();
  });
});
