/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { safeTrack } from './safe_track';

describe('safeTrack', () => {
  it('runs the report', () => {
    const report = jest.fn();
    safeTrack(report);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('swallows an error thrown by the report', () => {
    expect(() =>
      safeTrack(() => {
        throw new Error('boom');
      })
    ).not.toThrow();
  });
});
