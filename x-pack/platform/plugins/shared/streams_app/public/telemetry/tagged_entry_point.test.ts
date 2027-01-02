/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { takeTaggedEntryPoint } from './tagged_entry_point';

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
