/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { withAddedAssignees } from './bulk_actions';

describe('withAddedAssignees', () => {
  it('keeps the current assignees and adds only the new ones', () => {
    expect(withAddedAssignees(['alice', 'bob'], ['bob', 'carol'])).toEqual([
      'alice',
      'bob',
      'carol',
    ]);
  });
});
