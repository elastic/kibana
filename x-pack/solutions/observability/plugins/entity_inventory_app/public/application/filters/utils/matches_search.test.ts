/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { matchesSearch } from './matches_search';

describe('matchesSearch', () => {
  it('matches a text that the label contains', () => {
    expect(matchesSearch('prod-eu-west', 'eu')).toBe(true);
  });

  it('ignores the case on both sides', () => {
    expect(matchesSearch('Prod-EU', 'eu')).toBe(true);
    expect(matchesSearch('prod-eu', 'EU')).toBe(true);
  });

  it('ignores the spaces around the text', () => {
    expect(matchesSearch('prod-eu', '  eu ')).toBe(true);
  });

  it('keeps the spaces inside the text', () => {
    expect(matchesSearch('prod eu', 'prod eu')).toBe(true);
    expect(matchesSearch('prod-eu', 'prod eu')).toBe(false);
  });

  it('does not match a text that the label does not contain', () => {
    expect(matchesSearch('prod-eu', 'us')).toBe(false);
  });

  it('takes the wildcard characters literally', () => {
    expect(matchesSearch('prod-eu', '*')).toBe(false);
    expect(matchesSearch('a*b', 'a*b')).toBe(true);
  });

  it('matches everything when the text is empty', () => {
    expect(matchesSearch('prod-eu', '')).toBe(true);
    expect(matchesSearch('prod-eu', '   ')).toBe(true);
  });
});
