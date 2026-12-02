/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSessionsState } from './sessions_state';

const read = { isLoading: false, isError: false };

describe('getSessionsState', () => {
  it('is off only when the setting is off, whatever the read says', () => {
    expect(getSessionsState({ enabled: false, ...read })).toBe('off');
    expect(getSessionsState({ enabled: false, isLoading: false, isError: true })).toBe('off');
  });

  it('says a failed read failed, a pending one is loading, and a missing index is missing, never off', () => {
    expect(getSessionsState({ enabled: true, isLoading: false, isError: true })).toBe('error');
    expect(getSessionsState({ enabled: true, isLoading: true, isError: false })).toBe('loading');
    expect(getSessionsState({ enabled: true, ...read, missing: true })).toBe('missing');
    expect(getSessionsState({ enabled: true, ...read, missing: false })).toBe('ready');
  });
});
