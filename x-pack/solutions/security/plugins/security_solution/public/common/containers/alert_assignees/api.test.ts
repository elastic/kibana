/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSetAlertAssigneesBody } from './api';

const assignees = { add: ['user-1'], remove: ['user-2'] };

describe('buildSetAlertAssigneesBody', () => {
  it('builds an ids body', () => {
    expect(buildSetAlertAssigneesBody(assignees, { ids: ['a', 'b'] })).toEqual({
      assignees,
      ids: ['a', 'b'],
    });
  });

  it('builds a query body', () => {
    const query = { bool: { filter: [] } };
    const runtimeMappings = { field: { type: 'keyword' as const } };

    expect(buildSetAlertAssigneesBody(assignees, { query, runtimeMappings })).toEqual({
      assignees,
      query,
      conflicts: 'proceed',
      runtime_mappings: runtimeMappings,
    });
  });
});
