/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { SLOT_COUNT, Slot } from './constants';

describe('Slot', () => {
  // Two slots with one index, or an index past the array, would go unnoticed after a merge.
  it('gives each slot its own index, and the shared array one element per slot', () => {
    expect(Object.values(Slot).sort((a, b) => a - b)).toEqual(
      Array.from({ length: SLOT_COUNT }, (_, index) => index)
    );
  });
});
