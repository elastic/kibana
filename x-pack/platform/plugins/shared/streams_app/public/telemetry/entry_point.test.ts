/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { resolveEntryPoint, takeTaggedEntryPoint } from './entry_point';

describe('resolveEntryPoint', () => {
  it('attributes navigation from another app even if the document was reloaded', () => {
    const reload = { isFirstView: true, navigationType: 'reload' };
    expect(resolveEntryPoint(reload)).toEqual({ entry_point: 'reload' });
    expect(resolveEntryPoint({ ...reload, previousAppId: 'discover' })).toEqual({
      entry_point: 'navigation',
      from_app: 'discover',
    });
  });

  it('prefers a known tag and masks unknown app IDs', () => {
    const input = { isFirstView: true, previousAppId: 'custom-plugin' };
    expect(resolveEntryPoint({ ...input, taggedEntryPoint: 'onboarding' })).toEqual({
      entry_point: 'onboarding',
    });
    expect(resolveEntryPoint({ ...input, taggedEntryPoint: 'unknown' })).toEqual({
      entry_point: 'navigation',
      from_app: 'other',
    });
  });
});

describe('takeTaggedEntryPoint', () => {
  it('keeps the other location state keys and removes only the tag', () => {
    const history = {
      location: {
        pathname: '/v2/unit/default/map',
        search: '?a=1',
        hash: '',
        state: { entryPoint: 'onboarding', other: 'kept' },
      },
      replace: jest.fn(),
    };

    expect(takeTaggedEntryPoint(history)).toBe('onboarding');
    expect(history.replace).toHaveBeenCalledWith({ ...history.location, state: { other: 'kept' } });
  });
});
