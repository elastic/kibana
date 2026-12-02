/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildEntitiesByIdQuery } from './agent_queries';

describe('buildEntitiesByIdQuery', () => {
  it('reads rows by ID, 100 by default or as many as asked for', () => {
    expect(buildEntitiesByIdQuery('default', ['user:a', 'user:b'])).toContain('| LIMIT 100');
    const query = buildEntitiesByIdQuery('gen-demo', ['user:a', 'user:b'], 2);
    expect(query).toContain('entity.id IN ("user:a", "user:b")');
    expect(query).toContain('| LIMIT 2');
  });
});
