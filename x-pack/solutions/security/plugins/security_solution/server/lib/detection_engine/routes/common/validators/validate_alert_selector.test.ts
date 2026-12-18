/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { hasExactlyOneAlertSelector } from './validate_alert_selector';

describe('hasExactlyOneAlertSelector', () => {
  it.each([
    ['only ids', { ids: ['a'] }, true],
    ['only query', { query: {} }, true],
    ['both ids and query', { ids: ['a'], query: {} }, false],
    ['neither', { assignees: { add: [], remove: [] } }, false],
  ])('returns the expected result for %s', (_name, body, expected) => {
    expect(hasExactlyOneAlertSelector(body)).toBe(expected);
  });
});
