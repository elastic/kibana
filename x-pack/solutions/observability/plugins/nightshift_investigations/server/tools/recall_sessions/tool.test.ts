/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { deriveSearchTerms } from './tool';

describe('deriveSearchTerms', () => {
  it('keeps identifiers and long words, drops filler words, and longest come first', () => {
    expect(
      deriveSearchTerms('What happened with the checkout-service alert, ERR_TIMEOUT on node-7?')
    ).toEqual(['checkout-service', 'err_timeout', 'happened', 'node-7', 'alert']);
  });

  it('returns nothing for a query of filler words', () => {
    expect(deriveSearchTerms('what is this?')).toEqual([]);
  });
});
