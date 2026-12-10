/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { diffGraphQLSchemas } from './graphql_drift';
import { after, before, roots } from '../__fixtures__/graphql_fixtures';

describe('diffGraphQLSchemas', () => {
  it('attributes each change to the root fields reaching it, as request or response', () => {
    const changes = diffGraphQLSchemas(before, after, roots).map(
      ({ kind, id, operation, coordinate }) => `${operation} ${kind} ${id} ${coordinate}`
    );

    expect(changes.sort()).toEqual(
      [
        // The deprecated root field was removed
        'QUERY old breaking api-path-removed-with-deprecation Query.old',
        'QUERY items breaking request-parameter-default-value-changed Query.items(limit:)',
        'QUERY items non-breaking new-optional-request-property Query.items(q:)',
        // A value of an enum only sent, and of one only returned
        'QUERY items non-breaking request-property-enum-value-added State.ARCHIVED',
        'QUERY items breaking response-property-enum-value-added Color.BLUE',
        'MUTATION archive breaking response-property-enum-value-added Color.BLUE',
        'QUERY items breaking response-property-removed Item.size',
        'MUTATION archive breaking response-property-removed Item.size',
        'QUERY items breaking response-property-type-changed Item.name',
        'MUTATION archive breaking response-property-type-changed Item.name',
        'QUERY items non-breaking response-optional-property-added Item.title',
        'MUTATION archive non-breaking response-optional-property-added Item.title',
        'QUERY items deprecation response-property-deprecated Item.name',
        'MUTATION archive deprecation response-property-deprecated Item.name',
        'MUTATION archive non-breaking new-optional-request-property Mutation.archive(dry:)',
        'MUTATION archive breaking request-property-type-changed Opts.reason',
        'MUTATION archive breaking new-required-request-property Opts.mode',
        'MUTATION archive deprecation request-property-deprecated Opts.force',
      ].sort()
    );
  });
});

describe('diffGraphQLSchemas, beyond the fields of a root field', () => {
  const summary = (beforeSdl: string, afterSdl: string, rootFields: typeof roots) =>
    diffGraphQLSchemas(beforeSdl, afterSdl, rootFields)
      .map(({ kind, id, operation, coordinate }) => `${operation} ${kind} ${id} ${coordinate}`)
      .sort();

  it('attributes what a union or an interface can be to the roots whose response reaches it', () => {
    const base = `
      type Query { owner: Owner, node: Node }
      interface Node { id: ID }
      type Item implements Node { id: ID }
      type Person { name: String }
      type Team { name: String }
      union Owner = Person | Team
    `;
    const changed = `
      type Query { owner: Owner, node: Node }
      interface Node { id: ID }
      interface Extra { id: ID }
      type Item implements Node & Extra { id: ID }
      type Cog implements Node { id: ID }
      type Person { name: String }
      type Team { name: String }
      type Robot { name: String }
      union Owner = Person | Robot
    `;
    expect(
      summary(base, changed, [
        { method: 'query', path: 'owner' },
        { method: 'query', path: 'node' },
      ])
    ).toEqual(
      [
        'QUERY owner breaking response-property-one-of-added Owner',
        'QUERY owner non-breaking response-property-one-of-removed Owner',
        // A new type implementing Node widens it, though Item started to implement another
        // interface, which no root field returns
        'QUERY node breaking response-property-one-of-added Node',
      ].sort()
    );
  });

  it('reports an interface by the types it can be, whether an existing type starts to implement it or not', () => {
    const query = 'type Query { node: Node, other: Other }';
    const base = `${query}
      interface Node { id: ID }
      interface Other { id: ID }
      type Item implements Node { id: ID }
      type Old implements Other { id: ID }`;
    const rootFields = [
      { method: 'query', path: 'node' },
      { method: 'query', path: 'other' },
    ];
    // An existing type starts to implement Node, and Item stops
    expect(
      summary(
        base,
        `${query}
        interface Node { id: ID }
        interface Other { id: ID }
        type Item { id: ID }
        type Old implements Other & Node { id: ID }`,
        rootFields
      )
    ).toEqual([
      'QUERY node breaking response-property-one-of-added Node',
      'QUERY node non-breaking response-property-one-of-removed Node',
    ]);
  });

  it('reports a type that changed kind', () => {
    expect(
      summary(
        'type Query { thing: Thing } type Thing { id: ID }',
        'type Query { thing: Thing } interface Thing { id: ID }',
        [{ method: 'query', path: 'thing' }]
      )
    ).toEqual(['QUERY thing breaking response-property-type-changed Thing']);
  });

  it('attributes an enum that is sent and returned to the roots on each side', () => {
    const query = `
      type Query { status: Status }
      type Mutation { setStatus(status: Status): Boolean }
    `;
    const rootFields = [
      { method: 'query', path: 'status' },
      { method: 'mutation', path: 'setStatus' },
    ];
    expect(
      summary(`${query} enum Status { A B }`, `${query} enum Status { A B C }`, rootFields)
    ).toEqual([
      'MUTATION setStatus non-breaking request-property-enum-value-added Status.C',
      'QUERY status breaking response-property-enum-value-added Status.C',
    ]);
    expect(
      summary(`${query} enum Status { A B }`, `${query} enum Status { A }`, rootFields)
    ).toEqual([
      'MUTATION setStatus breaking request-property-enum-value-removed Status.B',
      'QUERY status non-breaking response-property-enum-value-removed Status.B',
    ]);
  });

  it('attributes the arguments of the fields below a root field to it', () => {
    const base = `
      type Query { items: [Item!]! }
      type Item { id: ID, updates(limit: Int = 5, source: Source, old: Int): [String] }
      enum Source { X }
    `;
    const changed = `
      type Query { items: [Item!]! }
      type Item {
        id: ID
        updates(limit: Int = 7, source: Source, old: Int @deprecated(reason: "no use"), q: String): [String]
      }
      enum Source { X Y }
    `;
    expect(summary(base, changed, [{ method: 'query', path: 'items' }])).toEqual(
      [
        'QUERY items breaking request-parameter-default-value-changed Item.updates(limit:)',
        'QUERY items deprecation request-property-deprecated Item.updates(old:)',
        // An enum only a nested argument takes is sent too
        'QUERY items non-breaking request-property-enum-value-added Source.Y',
        'QUERY items non-breaking new-optional-request-property Item.updates(q:)',
      ].sort()
    );
  });

  it('reports a deprecated enum value on each side it is used', () => {
    const query = `
      type Query { status: Status }
      type Mutation { setStatus(status: Status): Boolean }
    `;
    expect(
      summary(
        `${query} enum Status { A B }`,
        `${query} enum Status { A B @deprecated(reason: "retired") }`,
        [
          { method: 'query', path: 'status' },
          { method: 'mutation', path: 'setStatus' },
        ]
      )
    ).toEqual([
      'MUTATION setStatus deprecation request-property-enum-value-deprecated Status.B',
      'QUERY status deprecation response-property-enum-value-deprecated Status.B',
    ]);
  });
});
