/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { QueryDslQueryContainer } from '@elastic/elasticsearch/lib/api/types';
import { MAX_TERMS, type RelationshipsIndex } from './relationships_reader';

// The edges index: one document per relationship, `src` holding it, `kind` and `dst` its target.

/** The edges index of a space. Its template and install are still to come: today a generator creates it. */
export const getEdgesIndexName = (namespace: string): string => `entities-edges-${namespace}`;

/** The space's edges index, read for relationships of these kinds. */
export const edgesIndex = (namespace: string, kinds: readonly string[]): RelationshipsIndex => {
  const ofKinds: QueryDslQueryContainer = { terms: { kind: [...kinds] } };
  return {
    index: getEdgesIndexName(namespace),
    chunkSize: MAX_TERMS,
    query: (targetIds) => {
      const intoTargets: QueryDslQueryContainer = { terms: { dst: [...targetIds] } };
      return { bool: { filter: [ofKinds, intoTargets] } };
    },
    queryAll: { bool: { filter: [ofKinds] } },
    docvalueFields: ['src', 'kind', 'dst'],
    // Either query only matches edges that were asked for, so each hit is one relationship.
    relationshipsIn: ({ src, kind, dst }) => [
      { entityId: src?.[0] ?? '', kind: kind?.[0] ?? '', targetEntityId: dst?.[0] ?? '' },
    ],
  };
};
