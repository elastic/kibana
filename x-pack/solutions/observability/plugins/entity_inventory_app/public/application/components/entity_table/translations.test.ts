/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getActiveAlertsBadgeLabel } from './translations';

describe('getActiveAlertsBadgeLabel', () => {
  it('uses the singular for one alert', () => {
    expect(getActiveAlertsBadgeLabel(1)).toBe('1 active alert');
  });

  it.each([
    [0, '0 active alerts'],
    [3, '3 active alerts'],
    [1234, '1,234 active alerts'],
  ])('uses the plural for %p alerts', (count, label) => {
    expect(getActiveAlertsBadgeLabel(count)).toBe(label);
  });
});
