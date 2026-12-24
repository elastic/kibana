/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { sortFilterOptionsByLabel } from './sort_filter_options_by_label';

describe('sortFilterOptionsByLabel', () => {
  it('sorts labels alphabetically ignoring case', () => {
    const options = ['security', 'Action', 'alertzero', 'Triage'].map((label) => ({
      label,
      key: label,
    }));

    expect(sortFilterOptionsByLabel(options).map(({ label }) => label)).toEqual([
      'Action',
      'alertzero',
      'security',
      'Triage',
    ]);
  });

  it('does not mutate the input array', () => {
    const options = [{ label: 'b' }, { label: 'a' }];

    sortFilterOptionsByLabel(options);

    expect(options.map(({ label }) => label)).toEqual(['b', 'a']);
  });

  it('returns an empty array for no options', () => {
    expect(sortFilterOptionsByLabel([])).toEqual([]);
  });
});
