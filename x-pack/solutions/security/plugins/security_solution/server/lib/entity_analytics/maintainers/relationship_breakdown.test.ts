/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toRelationshipBreakdown } from './relationship_breakdown';

describe('toRelationshipBreakdown', () => {
  it('reports the entities, the ids written and the ids added and removed for each relationship type', () => {
    expect(
      toRelationshipBreakdown({
        sources: [],
        relationshipTypeApplied: { accesses_frequently: 5, accesses_infrequently: 3 },
        relationshipTypeLinks: { accesses_frequently: 12, accesses_infrequently: 3 },
        relationshipTypeLinkChanges: {
          accesses_frequently: { added: 4, removed: 1 },
          accesses_infrequently: { added: 0, removed: 0 },
        },
      })
    ).toEqual({
      breakdown: [
        { name: 'accesses_frequently', count: 5, links: 12, linksAdded: 4, linksRemoved: 1 },
        { name: 'accesses_infrequently', count: 3, links: 3, linksAdded: 0, linksRemoved: 0 },
      ],
    });
  });

  it('leaves out the ids added and removed for a relationship type whose changes are not known', () => {
    expect(
      toRelationshipBreakdown({
        sources: [],
        relationshipTypeApplied: { supervises: 5, owns: 2 },
        relationshipTypeLinks: { supervises: 40, owns: 6 },
        relationshipTypeLinkChanges: { owns: { added: 1, removed: 0 } },
      })
    ).toEqual({
      breakdown: [
        { name: 'supervises', count: 5, links: 40 },
        { name: 'owns', count: 2, links: 6, linksAdded: 1, linksRemoved: 0 },
      ],
    });
  });

  it('has no breakdown when nothing was written', () => {
    expect(
      toRelationshipBreakdown({
        sources: [],
        relationshipTypeApplied: {},
        relationshipTypeLinks: {},
        relationshipTypeLinkChanges: {},
      })
    ).toEqual({});
  });
});
