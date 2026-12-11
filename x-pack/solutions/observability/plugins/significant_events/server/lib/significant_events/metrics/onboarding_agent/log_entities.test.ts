/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { extractEqualities } from './log_entities';

describe('extractEqualities', () => {
  it('collects equality conditions through and/or nesting', () => {
    expect(
      extractEqualities({
        and: [
          { field: 'service.name', eq: 'checkout' },
          {
            or: [
              { field: 'k8s.namespace.name', eq: 'shop' },
              { field: 'x', gt: 3 },
            ],
          },
        ],
      })
    ).toEqual([
      { field: 'service.name', value: 'checkout' },
      { field: 'k8s.namespace.name', value: 'shop' },
    ]);
  });

  it('returns nothing for a KI without a filter', () => {
    expect(extractEqualities(undefined)).toEqual([]);
  });
});
