/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { countTracks } from './animations';

describe('countTracks', () => {
  it('counts plain tracks', () => {
    expect(countTracks('1fr 2fr  0.5fr')).toBe(3);
  });

  it('counts a minmax() with a space inside as one track', () => {
    expect(countTracks('minmax(96px, 1fr) minmax(96px, 0.5fr)')).toBe(2);
  });

  it('counts the tracks of a repeat()', () => {
    expect(countTracks(' repeat(1, 1fr) ')).toBe(1);
    expect(countTracks('repeat(3, minmax(96px, 1fr)) 50px')).toBe(4);
  });
});
