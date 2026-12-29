/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getUnsupportedFindAggsReason } from './validate_find_aggs';

const TOP_HITS_REASON = 'Invalid aggregation: top_hits aggregations are not supported by this API';
const hits = { top_hits: { size: 1 } };
const byTitle = { terms: { field: 'dashboard.attributes.title' } };

describe('getUnsupportedFindAggsReason', () => {
  it('allows type attributes, root fields and aggregations named like the blocked ones', () => {
    expect(
      getUnsupportedFindAggsReason({
        top_hits: { ...byTitle, aggs: { latest: { max: { field: 'dashboard.updated_at' } } } },
        by_type: { terms: { field: 'type' } },
        namespaces: { terms: { field: 'ingest-agent-policies.attributes.namespace' } },
      })
    ).toBeUndefined();
  });

  it.each([
    ['at the root', { hits }],
    ['under `aggs`', { by_title: { ...byTitle, aggs: { hits } } }],
    ['under `aggregations`', { by_title: { ...byTitle, aggregations: { hits } } }],
    ['in an array-shaped map', [hits]],
    ['in a nested array-shaped map', { by_title: { ...byTitle, aggs: [hits] } }],
  ])('rejects a top_hits %s', (_, aggs) => {
    expect(getUnsupportedFindAggsReason(aggs)).toBe(TOP_HITS_REASON);
  });

  it.each([
    ['namespaces', { spaces: { terms: { field: 'namespaces' } } }],
    ['dashboard.namespace', { spaces: { terms: { field: 'dashboard.namespace' } } }],
    ['namespaces', { in_space: { filter: { term: { namespaces: 'secret' } } } }],
    [
      'dashboard.namespaces',
      {
        probe: {
          filters: {
            filters: { a: { bool: { filter: [{ range: { 'dashboard.namespaces': {} } }] } } },
          },
        },
      },
    ],
  ])('rejects aggregating on `%s`', (field, aggs) => {
    expect(getUnsupportedFindAggsReason(aggs)).toBe(
      `Invalid aggregation: aggregating on [${field}] is not supported by this API`
    );
  });
});
