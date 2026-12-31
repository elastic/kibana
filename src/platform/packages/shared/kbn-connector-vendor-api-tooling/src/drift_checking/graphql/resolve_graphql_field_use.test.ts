/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { resolveGraphQLFieldUse, usesCoordinate } from './resolve_graphql_field_use';
import { before } from '../__fixtures__/graphql_fixtures';

describe('resolveGraphQLFieldUse', () => {
  it('resolves read, passed and sent paths to schema coordinates', () => {
    expect(
      resolveGraphQLFieldUse(
        before,
        { method: 'query', path: 'items' },
        {
          read: ['items', 'items/name'],
          copied: [],
          returned: ['items/owner'],
          sent: ['ids', 'ids/items', 'state'],
          selected: ['color', 'name', 'owner', 'owner/email'],
        }
      )
    ).toEqual({
      read: ['Item.name'],
      // Only what the query selects under what it returns
      passed: ['Item.owner', 'User.email'],
      types: ['User'],
      selectedFields: ['Item.color', 'Item.name', 'Item.owner', 'User.email'],
      sent: ['Query.items(ids:)', 'Query.items(state:)'],
      sentTypes: ['State'],
      sentValues: [],
      omitted: [],
    });
  });

  it('takes everything the passed types reach without a recorded selection', () => {
    expect(
      resolveGraphQLFieldUse(
        before,
        { method: 'query', path: 'items' },
        { read: [], copied: [], returned: ['items/owner'] }
      )
    ).toMatchObject({ passed: ['Item.owner', 'User'] });
  });

  it('reads a field by the alias the query gave it', () => {
    expect(
      resolveGraphQLFieldUse(
        before,
        { method: 'query', path: 'items' },
        {
          read: ['items', 'items/label'],
          copied: [],
          returned: [],
          selected: ['name'],
          aliased: ['label=name'],
        }
      )
    ).toMatchObject({ read: ['Item.name'] });
  });

  it('keeps a field named items from being taken for the elements of a list', () => {
    const page = `
      type Query { page: Page }
      type Page { items: [Item!]!, cursor: String }
      type Item { id: ID }
    `;
    // Returning `page.items` passes along the items, not the cursor beside them
    expect(
      resolveGraphQLFieldUse(
        page,
        { method: 'query', path: 'page' },
        { read: [], copied: [], returned: ['items'], selected: ['cursor', 'items', 'items/id'] }
      )
    ).toMatchObject({ passed: ['Item.id', 'Page.items'] });
  });

  it('finds a field of an interface under the fragment on its type', () => {
    const node = `
      type Query { node: Node }
      interface Node { id: ID }
      type Item implements Node { id: ID, title: String }
    `;
    expect(
      resolveGraphQLFieldUse(
        node,
        { method: 'query', path: 'node' },
        { read: ['title'], copied: [], returned: [], selected: ['title'] }
      )
    ).toMatchObject({ read: ['Item.title'], selectedFields: ['Item.title'] });
  });

  it('resolves the arguments sent to the fields below the root field', () => {
    const nested = `
      type Query { items: [Item!]! }
      type Item { id: ID, updates(limit: Int, source: Source): [String] }
      enum Source { X }
    `;
    expect(
      resolveGraphQLFieldUse(
        nested,
        { method: 'query', path: 'items' },
        {
          read: [],
          copied: [],
          returned: [],
          sent: ['updates(limit:)', 'updates(source:)'],
          selected: ['updates'],
        }
      )
    ).toMatchObject({
      sent: ['Item.updates(limit:)', 'Item.updates(source:)'],
      sentTypes: ['Source'],
      selectedFields: ['Item.updates'],
    });
  });

  it('finds the enum values an action sends, and the arguments some selection leaves out', () => {
    const use = resolveGraphQLFieldUse(
      before,
      { method: 'query', path: 'items' },
      {
        read: [],
        copied: [],
        returned: [],
        sent: ['state', 'limit'],
        values: ['state=OPEN', 'limit=not an enum', 'ids/items=1'],
        // One call sends every argument and another only `ids`; the field below has none
        occurrences: ['(ids,limit,state)', '(ids)', 'owner()'],
      }
    );

    expect(use).toMatchObject({
      sentValues: ['State.OPEN'],
      omitted: ['Query.items(limit:)', 'Query.items(state:)'],
    });
  });

  it('keeps every field a response key was aliased to, as calls may differ', () => {
    expect(
      resolveGraphQLFieldUse(
        before,
        { method: 'query', path: 'items' },
        {
          read: ['items/label'],
          copied: [],
          returned: [],
          selected: ['name', 'size'],
          aliased: ['label=name', 'label=size'],
        }
      )
    ).toMatchObject({ read: ['Item.name', 'Item.size'] });
  });

  it('says whether an action uses what a change names', () => {
    const use = resolveGraphQLFieldUse(
      before,
      { method: 'mutation', path: 'archive' },
      {
        read: ['color', 'name'],
        copied: [],
        returned: [],
        sent: ['opts', 'opts/reason'],
        selected: ['color', 'name'],
      }
    );

    expect(use).toBeDefined();
    if (!use) {
      return;
    }
    const uses = (id: string, coordinate: string) => usesCoordinate(use, { id, coordinate });
    expect(uses('response-property-deprecated', 'Item.name')).toBe(true);
    expect(uses('response-property-removed', 'Item.size')).toBe(false);
    // An enum value concerns the actions getting that enum
    expect(uses('response-property-enum-value-added', 'Color.BLUE')).toBe(true);
    expect(uses('request-property-deprecated', 'Opts.reason')).toBe(true);
    // It sends `opts`, but not `force`
    expect(uses('request-property-deprecated', 'Opts.force')).toBe(false);
  });

  it('counts a deprecated field the query selects, though the handler never reads it', () => {
    const use = {
      read: [],
      passed: [],
      types: ['Owner'],
      selectedFields: ['Item.legacy'],
      sent: [],
      sentTypes: [],
      sentValues: [],
      omitted: [],
    };
    const uses = (id: string, coordinate: string) => usesCoordinate(use, { id, coordinate });
    expect(uses('response-property-deprecated', 'Item.legacy')).toBe(true);
    // Only a deprecation concerns it: removing a field it doesn't read breaks nothing it reads
    expect(uses('response-property-removed', 'Item.legacy')).toBe(false);
    // What a union can be concerns the actions getting it
    expect(uses('response-property-one-of-added', 'Owner')).toBe(true);
    expect(uses('response-property-one-of-added', 'Other')).toBe(false);
  });

  it('concerns an action by the enum value it sends, not by the enum', () => {
    const use = {
      read: [],
      passed: [],
      types: [],
      selectedFields: [],
      sent: ['Query.items(state:)'],
      sentTypes: ['State'],
      sentValues: ['State.OPEN'],
      omitted: [],
    };
    const id = 'request-property-enum-value-deprecated';
    expect(usesCoordinate(use, { id, coordinate: 'State.OPEN' })).toBe(true);
    expect(usesCoordinate(use, { id, coordinate: 'State.CLOSED' })).toBe(false);
  });

  // A change to either member's field concerns the query, whichever the response holds
  it('finds a field of every union member that has it', () => {
    const search = `
      type Query { search: Result }
      union Result = Issue | Board
      type Issue { name: String, number: Int }
      type Board { name: String }
    `;
    expect(
      resolveGraphQLFieldUse(
        search,
        { method: 'query', path: 'search' },
        { read: ['name'], copied: [], returned: [], selected: ['name'] }
      )
    ).toMatchObject({
      read: ['Board.name', 'Issue.name'],
      selectedFields: ['Board.name', 'Issue.name'],
    });
  });

  it('finds a field only on the union members the query selects it on', () => {
    const search = `
      type Query { search: Result }
      union Result = Issue | Board
      type Issue { name: String }
      type Board { name: String, id: ID }
    `;
    // ... on Issue { name } ... on Board { id }
    expect(
      resolveGraphQLFieldUse(
        search,
        { method: 'query', path: 'search' },
        {
          read: ['name'],
          copied: [],
          returned: [],
          selected: ['id', 'name'],
          conditions: ['id=Board', 'name=Issue'],
        }
      )
    ).toMatchObject({ read: ['Issue.name'], selectedFields: ['Board.id', 'Issue.name'] });
  });

  it('finds a field on every type of an interface the query selects it on', () => {
    const node = `
      type Query { node: Node }
      interface Node { name: String }
      type Item implements Node { name: String }
      type Board implements Node { name: String }
    `;
    // node { name }
    expect(
      resolveGraphQLFieldUse(
        node,
        { method: 'query', path: 'node' },
        { read: ['name'], copied: [], returned: [], selected: ['name'], conditions: ['name='] }
      )
    ).toMatchObject({ read: ['Board.name', 'Item.name', 'Node.name'] });
  });

  it('reads a scalar root field as the root field itself', () => {
    expect(
      resolveGraphQLFieldUse(
        before,
        { method: 'query', path: 'old' },
        { read: [''], copied: [], returned: [] }
      )
    ).toMatchObject({ read: ['Query.old'] });
  });
});
