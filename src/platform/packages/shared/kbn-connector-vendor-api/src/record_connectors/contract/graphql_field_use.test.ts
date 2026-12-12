/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FieldUse } from './field_use';
import { createFieldUse } from './field_use';
import { trackGraphQLFieldUse } from './graphql_field_use';

const trackRoots = (response: unknown, query: string) => {
  const uses = new Map<string, FieldUse>();
  const tracked = trackGraphQLFieldUse(response, { query }, ({ path }) => {
    const use = uses.get(path) ?? createFieldUse();
    uses.set(path, use);
    return use;
  }) as { data: Record<string, unknown> };
  return { tracked, uses };
};

describe('trackGraphQLFieldUse', () => {
  it('records reading a scalar root result as a read of the root field', () => {
    const { tracked, uses } = trackRoots(
      { data: { count: 3, items: [{ id: '1' }] } },
      'query { count items { id } }'
    );

    expect(tracked.data.count).toBe(3);
    expect([...(uses.get('count')?.read ?? [])]).toEqual(['']);
    expect([...(uses.get('items')?.read ?? [])]).toEqual([]);
  });

  it('records a null root result read as a read of the root field', () => {
    const { tracked, uses } = trackRoots({ data: { viewer: null } }, 'query { viewer { id } }');

    expect(tracked.data.viewer).toBeNull();
    expect([...(uses.get('viewer')?.read ?? [])]).toEqual(['']);
  });

  it('records a copy of the data as reading its scalar roots', () => {
    const { tracked, uses } = trackRoots({ data: { count: 3 } }, 'query { count }');

    expect({ ...tracked.data }).toEqual({ count: 3 });
    expect([...(uses.get('count')?.read ?? [])]).toEqual(['']);
  });

  it('records the type condition of the fragment each field is selected under', () => {
    const { uses } = trackRoots(
      { data: { search: [] } },
      `query {
        search {
          __typename
          ... on Issue { name }
          ...BoardFields
        }
      }
      fragment BoardFields on Board { id ... { name } }`
    );

    expect([...(uses.get('search')?.conditions ?? [])].sort()).toEqual([
      'id=Board',
      'name=Board',
      'name=Issue',
    ]);
  });

  it("doesn't record a scalar root the handler leaves alone", () => {
    const { uses } = trackRoots({ data: { count: 3 } }, 'query { count }');

    expect([...(uses.get('count')?.read ?? [])]).toEqual([]);
  });
});
