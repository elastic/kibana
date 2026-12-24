/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createSourceAssigner } from './source_assignment';

describe('createSourceAssigner', () => {
  it('sends everything to the only source', () => {
    const assign = createSourceAssigner(['a'], 'storefront');

    expect(['storefront', 'cart', 'payment'].map(assign)).toEqual(['a', 'a', 'a']);
  });

  it('gives the entry service the first source and spreads the rest over the others', () => {
    const assign = createSourceAssigner(['edge', 'b1', 'b2'], 'storefront');

    expect(['cart', 'storefront', 'payment', 'inventory'].map(assign)).toEqual([
      'b1',
      'edge',
      'b2',
      'b1',
    ]);
  });

  it('keeps a service on the source it was first given', () => {
    const assign = createSourceAssigner(['edge', 'b1', 'b2'], 'storefront');

    expect(['cart', 'payment', 'cart', 'payment'].map(assign)).toEqual(['b1', 'b2', 'b1', 'b2']);
  });
});
