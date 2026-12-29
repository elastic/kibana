/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mobilePanelQuery } from './filters';
import { OTHER_RELEASE_KEY, withRelease } from './releases';

describe('release queries', () => {
  it('has an "Other" key no release can have: releases without a name are dropped', () => {
    const query = mobilePanelQuery({
      serviceName: 'shop-mobile',
      filters: { release: [{ value: '2.0.0', exclude: false }] },
    });

    expect(OTHER_RELEASE_KEY).toBe('');
    expect(withRelease(query).print('basic')).toContain('!= ""');
  });
});
