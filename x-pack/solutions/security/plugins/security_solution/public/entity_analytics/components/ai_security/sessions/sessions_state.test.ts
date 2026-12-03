/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSessionsState } from './sessions_state';

const read = { isLoading: false, isError: false };

describe('getSessionsState', () => {
  it('says a failed read failed, a pending one is loading, and a missing index is missing', () => {
    expect(getSessionsState({ isLoading: false, isError: true })).toBe('error');
    expect(getSessionsState({ isLoading: true, isError: false })).toBe('loading');
    expect(getSessionsState({ ...read, missing: true })).toBe('missing');
    expect(getSessionsState({ ...read, missing: false })).toBe('ready');
  });
});
