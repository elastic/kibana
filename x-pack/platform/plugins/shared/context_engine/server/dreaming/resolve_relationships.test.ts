/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  dreamRelationshipChangeSetSchema,
  type DreamRelationshipChangeSet,
} from '../../common/step_types/apply_dream_relationships';
import type { DreamedKi } from './dreamed_ki';
import { relationshipId, relationshipKey } from './ids';
import type { KiPermissions } from './permissions';
import {
  relationshipRefsOf,
  relationshipTypesOf,
  resolveRelationships,
  type ResolveRelationshipsContext,
} from './resolve_relationships';

const restricted: KiPermissions = {
  kibana: { privileges: [{ space: 'default', name: ['ai_index:support/read'], count: 1 }] },
};

const priya: DreamedKi = {
  id: 'entity-person--priya',
  type: 'entity.person',
  title: 'Priya',
  references: [
    { uri: 'ki://m-1', relation: 'derived_from' },
    { uri: 'ki://m-2', relation: 'derived_from' },
  ],
};

const alex: DreamedKi = {
  id: 'entity-person--alex',
  type: 'entity.person',
  title: 'Alex',
  references: [{ uri: 'ki://m-2', relation: 'derived_from' }],
};

const lyon: DreamedKi = {
  id: 'entity-city--lyon',
  type: 'entity.city',
  title: 'Lyon',
  references: [{ uri: 'ki://m-old', relation: 'derived_from' }],
};

const paris: DreamedKi = {
  id: 'entity-city--paris',
  type: 'entity.city',
  title: 'Paris',
  references: [{ uri: 'ki://m-2', relation: 'derived_from' }],
};

const reviews: DreamedKi = {
  id: 'fact-weekly-review',
  type: 'fact.routine',
  title: 'Priya reviews Alex every Monday',
  references: [{ uri: 'ki://m-2', relation: 'derived_from' }],
};

const existingManages: DreamedKi = {
  id: relationshipId(relationshipKey(priya.id, 'manages', alex.id)),
  type: 'memory.relationship',
  title: 'Priya manages Alex',
  description: 'Priya is the team lead Alex reports to.',
};

const context = (
  overrides: Partial<ResolveRelationshipsContext> = {}
): ResolveRelationshipsContext => ({
  relationshipTypes: relationshipTypesOf({
    enabled: true,
    entities: { nodes: [{ type: 'person' }, { type: 'city' }] },
    relationships: [{ type: 'manages' }, { type: 'lives_in' }],
  }),
  memoryPermissions: new Map([
    ['m-1', undefined],
    ['m-2', undefined],
  ]),
  ends: new Map([
    [priya.id, priya],
    [alex.id, alex],
    [lyon.id, lyon],
    [reviews.id, reviews],
  ]),
  existing: new Map(),
  ...overrides,
});

const changeSet = (
  relationships: DreamRelationshipChangeSet['relationships']
): DreamRelationshipChangeSet => dreamRelationshipChangeSetSchema.parse({ relationships });

const manages = { from: priya.id, relation: 'manages', to: alex.id };

describe('relationshipRefsOf', () => {
  it('lists the ends and relationship ids a change set names, once each', () => {
    expect(
      relationshipRefsOf(
        changeSet([
          { ...manages, description: 'A' },
          { ...manages, description: 'B' },
          { from: alex.id, relation: 'lives_in', to: lyon.id, description: 'C' },
        ])
      )
    ).toEqual({
      ends: [priya.id, alex.id, lyon.id],
      relationships: [
        existingManages.id,
        relationshipId(relationshipKey(alex.id, 'lives_in', lyon.id)),
      ],
    });
  });
});

describe('resolveRelationships', () => {
  it('links two ends, based on the batch memories both cite', () => {
    expect(
      resolveRelationships(changeSet([{ ...manages, description: 'Priya leads Alex.' }]), context())
    ).toEqual({
      operations: [
        {
          op: 'upsert_relationship',
          id: existingManages.id,
          relation: 'manages',
          from: { id: priya.id, title: 'Priya' },
          to: { id: alex.id, title: 'Alex' },
          description: 'Priya leads Alex.',
          sourceMemoryIds: ['m-2'],
        },
      ],
      rejected: [],
    });
  });

  it('falls back to the batch memories either end cites', () => {
    const { operations } = resolveRelationships(
      changeSet([{ from: priya.id, relation: 'lives_in', to: lyon.id, description: 'In Lyon.' }]),
      context()
    );

    expect(operations).toEqual([expect.objectContaining({ sourceMemoryIds: ['m-1', 'm-2'] })]);
  });

  it('links a fact to an entity it is about with the built-in about type', () => {
    const { operations, rejected } = resolveRelationships(
      changeSet([{ from: reviews.id, relation: 'about', to: alex.id, description: 'Alex.' }]),
      context()
    );

    expect(rejected).toEqual([]);
    expect(operations).toEqual([
      expect.objectContaining({
        id: relationshipId(relationshipKey(reviews.id, 'about', alex.id)),
        relation: 'about',
        from: { id: reviews.id, title: reviews.title },
        to: { id: alex.id, title: alex.title },
        sourceMemoryIds: ['m-2'],
      }),
    ]);
  });

  it('rejects a relationship listed twice, keeping the first', () => {
    const { operations, rejected } = resolveRelationships(
      changeSet([
        { ...manages, description: 'First.' },
        { ...manages, description: 'Second.' },
      ]),
      context()
    );

    expect(operations).toEqual([expect.objectContaining({ description: 'First.' })]);
    expect(rejected).toEqual([
      { item: `relationship ${priya.id} manages ${alex.id}`, reason: 'is listed twice' },
    ]);
  });

  it('keeps the current description when an update leaves it out', () => {
    const { operations } = resolveRelationships(
      changeSet([manages]),
      context({ existing: new Map([[existingManages.id, existingManages]]) })
    );

    expect(operations).toEqual([
      expect.objectContaining({ description: existingManages.description }),
    ]);
  });

  it('deletes an existing relationship', () => {
    expect(
      resolveRelationships(
        changeSet([{ ...manages, delete: true }]),
        context({ existing: new Map([[existingManages.id, existingManages]]) })
      )
    ).toEqual({ operations: [{ op: 'delete', id: existingManages.id }], rejected: [] });
  });

  it.each([
    [
      'an AI index without relationship types',
      { ...manages, description: 'D' },
      { relationshipTypes: new Map() },
      'this AI index does not build relationships',
    ],
    [
      'a type that is not configured',
      { from: priya.id, relation: 'knows', to: alex.id, description: 'D' },
      {},
      "relationship type 'knows' is not configured",
    ],
    [
      'an item linked to itself',
      { from: priya.id, relation: 'manages', to: priya.id, description: 'D' },
      {},
      'links an item to itself',
    ],
    [
      'an end that is not a known fact or entity',
      { from: priya.id, relation: 'manages', to: 'entity-person--zoe', description: 'D' },
      {},
      "'entity-person--zoe' is not an existing fact or entity",
    ],
    [
      'about from an entity',
      { from: priya.id, relation: 'about', to: alex.id, description: 'D' },
      {},
      "'about' links a fact to an entity",
    ],
    [
      'a configured type from a fact',
      { from: reviews.id, relation: 'manages', to: alex.id, description: 'D' },
      {},
      "'manages' links two entities; a fact links with 'about'",
    ],
    [
      'deleting a relationship that does not exist',
      { ...manages, delete: true },
      {},
      'only an existing relationship can be deleted',
    ],
    [
      'a new relationship without a description',
      manages,
      {},
      'a new relationship needs a description',
    ],
    [
      'ends not based on these memories',
      { ...manages, description: 'D' },
      { memoryPermissions: new Map([['m-9', undefined]]) },
      'neither end is based on these memories',
    ],
    [
      'deleting a relationship whose ends are not based on these memories',
      { ...manages, delete: true },
      {
        memoryPermissions: new Map([['m-9', undefined]]),
        existing: new Map([[existingManages.id, existingManages]]),
      },
      'neither end is based on these memories',
    ],
    [
      'an end with other permissions than its memories',
      { ...manages, description: 'D' },
      {
        memoryPermissions: new Map<string, KiPermissions | undefined>([
          ['m-1', restricted],
          ['m-2', restricted],
        ]),
        ends: new Map([
          [priya.id, { ...priya, permissions: restricted }],
          [alex.id, alex],
        ]),
      },
      `'${alex.id}' has different permissions than the memories behind it`,
    ],
  ])('rejects %s', (_, relationship, overrides, reason) => {
    const { from, relation, to } = relationship;

    expect(resolveRelationships(changeSet([relationship]), context(overrides))).toEqual({
      operations: [],
      rejected: [{ item: `relationship ${from} ${relation} ${to}`, reason }],
    });
  });

  describe('with entity types for the ends', () => {
    const typedContext = (overrides: Partial<ResolveRelationshipsContext> = {}) =>
      context({
        relationshipTypes: relationshipTypesOf({
          enabled: true,
          entities: { nodes: [{ type: 'person' }, { type: 'city' }] },
          relationships: [
            { type: 'manages', from: ['person'], to: ['person'] },
            { type: 'lives_in', from: ['person'], to: ['city'] },
            { type: 'visited', to: ['city'] },
          ],
        }),
        ...overrides,
      });

    it('maps each end to the KI types it allows, and leaves an unset end open', () => {
      expect(
        relationshipTypesOf({
          enabled: true,
          entities: { nodes: [{ type: 'person' }, { type: 'city' }] },
          relationships: [{ type: 'visited', to: ['city'] }],
        })
      ).toEqual(new Map([['visited', { from: undefined, to: new Set(['entity.city']) }]]));
    });

    it('links ends of the configured types', () => {
      const { operations, rejected } = resolveRelationships(
        changeSet([
          { from: priya.id, relation: 'lives_in', to: lyon.id, description: 'In Lyon.' },
          { from: priya.id, relation: 'visited', to: lyon.id, description: 'Went to Lyon.' },
        ]),
        typedContext()
      );

      expect(rejected).toEqual([]);
      expect(operations).toHaveLength(2);
    });

    it.each([
      [
        'a from end of another type',
        { from: lyon.id, relation: 'lives_in', to: paris.id },
        "'lives_in' goes from entity.person, not entity.city",
      ],
      [
        'a to end of another type',
        { from: priya.id, relation: 'lives_in', to: alex.id },
        "'lives_in' goes to entity.city, not entity.person",
      ],
      [
        'a to end of another type when the from end is open',
        { from: lyon.id, relation: 'visited', to: alex.id },
        "'visited' goes to entity.city, not entity.person",
      ],
    ])('rejects %s', (_, { from, relation, to }, reason) => {
      expect(
        resolveRelationships(
          changeSet([{ from, relation, to, description: 'D' }]),
          typedContext({ ends: new Map([...context().ends, [paris.id, paris]]) })
        )
      ).toEqual({
        operations: [],
        rejected: [{ item: `relationship ${from} ${relation} ${to}`, reason }],
      });
    });

    it('still deletes an existing relationship whose ends no longer fit', () => {
      const livesInKey = relationshipKey(priya.id, 'lives_in', alex.id);
      const stale: DreamedKi = {
        id: relationshipId(livesInKey),
        type: 'memory.relationship',
        title: 'Priya lives in Alex',
      };

      expect(
        resolveRelationships(
          changeSet([{ from: priya.id, relation: 'lives_in', to: alex.id, delete: true }]),
          typedContext({ existing: new Map([[stale.id, stale]]) })
        )
      ).toEqual({ operations: [{ op: 'delete', id: stale.id }], rejected: [] });
    });
  });
});
