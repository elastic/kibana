/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { compareGraphQLFields } from './compare_graphql_fields';
import { after, before } from '../__fixtures__/graphql_fixtures';

describe('compareGraphQLFields', () => {
  it('describes how the fields an action reads changed', () => {
    expect(
      compareGraphQLFields(before, after, { method: 'query', path: 'items' }, [
        'items/id',
        'items/name',
        'items/size',
      ])
    ).toEqual([
      { field: 'items/name', changes: ['can now be null', 'deprecated'] },
      { field: 'items/size', changes: ['not in the latest spec'] },
    ]);
  });
});

describe("compareGraphQLFields, beyond a field's name", () => {
  const compare = (beforeSdl: string, afterSdl: string, fields: string[]) =>
    compareGraphQLFields(beforeSdl, afterSdl, { method: 'query', path: 'items' }, fields);

  it('reports the values a read enum gained or lost, which leave its name as it was', () => {
    const schema = (values: string) => `
      type Query { items: [Item!]! }
      enum Color { ${values} }
      type Item { color: Color }
    `;
    expect(compare(schema('RED GREEN'), schema('RED GREEN BLUE'), ['items/color'])).toEqual([
      { field: 'items/color', changes: ['enum value added: BLUE'] },
    ]);
    expect(compare(schema('RED GREEN'), schema('RED'), ['items/color'])).toEqual([
      { field: 'items/color', changes: ['enum value removed: GREEN'] },
    ]);
  });

  it('reports the types a read union gained', () => {
    const schema = (members: string) => `
      type Query { items: [Item!]! }
      type Person { name: String }
      type Robot { name: String }
      union Owner = ${members}
      type Item { owner: Owner }
    `;
    expect(compare(schema('Person'), schema('Person | Robot'), ['items/owner'])).toEqual([
      { field: 'items/owner', changes: ['type added: Robot'] },
    ]);
  });

  it('reports the shape of what the root field returns, as a handler reads it from there', () => {
    const list = 'type Query { items: [Item!]! } type Item { name: String }';
    const single = 'type Query { items: Item! } type Item { name: String }';
    expect(compare(list, single, ['items/name'])).toEqual([
      { field: 'items', changes: ['type [Item!]! → Item!'] },
    ]);
    // Nothing is read from it, so its shape doesn't concern the action
    expect(compare(list, single, [])).toEqual([]);
  });
});
