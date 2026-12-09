/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { assignSourceColors } from './source_colors';

describe('assignSourceColors', () => {
  const palette = ['red', 'green', 'blue'];

  it('gives each source its own colour, whatever order they were seen in', () => {
    const forward = assignSourceColors(['rootly', 'github', 'pagerduty'], palette);
    const backward = assignSourceColors(['pagerduty', 'github', 'rootly'], palette);
    expect([...forward]).toEqual([...backward]);
    expect(forward.get('github')).toBe('red');
    expect(forward.get('pagerduty')).toBe('green');
    expect(forward.get('rootly')).toBe('blue');
  });

  it('cycles through the palette when there are more sources than colours', () => {
    const colors = assignSourceColors(['a', 'b', 'c', 'd'], palette);
    expect(colors.get('d')).toBe('red');
  });
});
